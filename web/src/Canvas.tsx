import { useCallback, useEffect, useId, useRef, useState } from "react";
import type {
  DesignerEdge,
  ProjectDocument,
  ProjectNode,
  VisualKind,
} from "./model";
import type { NodeProgressState } from "./graph-contract";
import CanvasConnectLayer from "./CanvasConnectLayer";
import CanvasMinimap from "./CanvasMinimap";
import { deleteConnector } from "./canvas-connect";
import {
  clampGroupDelta,
  clientToWorld,
  nodeIntersectsRect,
  normalizeRect,
  type Point,
} from "./canvas-selection";
import {
  clampScroll,
  clampZoom,
  contentBounds,
  fitZoom,
  roundZoom,
  scrollToCenterBounds,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  ZOOM_MAX,
  ZOOM_MIN,
  ZOOM_STEP,
  zoomAfterWheel,
  zoomTowardCursor,
} from "./canvas-viewport";
import "./canvas.css";

/** Read-only run overlay for one node; rendered as plain React text. */
export interface CanvasNodeState {
  state: NodeProgressState;
  routePort?: string | null;
  skipReason?: string | null;
}

interface CanvasProps {
  title?: string;
  contextLabel?: string;
  document: ProjectDocument;
  selectedId: string;
  /** Multi-selection; defaults to [selectedId] when omitted. */
  selectedIds?: readonly string[];
  onSelect: (id: string) => void;
  onToggleSelect?: (id: string) => void;
  onSelectMany?: (ids: string[], primary?: string) => void;
  onMove: (id: string, dx: number, dy: number) => void;
  onMoveMany?: (ids: string[], dx: number, dy: number) => void;
  nodeStates?: Record<string, CanvasNodeState>;
  /** Node ids with validation issues, mapped to issue counts. */
  issueNodes?: Record<string, number>;
  /** Palette drag-drop highlight (TVD-28); optional so move/select owners stay free. */
  paletteDropTargetId?: string | null;
  paletteDropValid?: boolean;
  paletteDropActive?: boolean;
  /** When set, enables port-to-port connect / rewire / delete (TVD-31). */
  connectors?: {
    selectedEdgeId: string | null;
    onSelectEdge: (edgeId: string | null) => void;
    onDocumentEdit: (
      next: ProjectDocument,
      selectedId: string,
      notice?: string,
    ) => void;
    onConnectError: (message: string) => void;
  };
  /** One-click hierarchical layout (TVD-33); parent owns history/undo. */
  onAutoLayout?: () => void;
}

const WIDTH = WORLD_WIDTH;
const HEIGHT = WORLD_HEIGHT;
const DRAG_THRESHOLD = 4;

type PanState = {
  pointerId: number;
  originX: number;
  originY: number;
  scrollLeft: number;
  scrollTop: number;
};
const ASSETS: Partial<Record<VisualKind, string>> = {
  start: new URL("./assets/start.svg", import.meta.url).href,
  approval: new URL("./assets/approval.svg", import.meta.url).href,
  decision: new URL("./assets/decision.svg", import.meta.url).href,
  reference: new URL("./assets/reference.svg", import.meta.url).href,
  update: new URL("./assets/update.svg", import.meta.url).href,
  subworkflow: new URL("./assets/subworkflow.svg", import.meta.url).href,
};

function radius(node: ProjectNode) {
  return node.kind === "decision"
    ? 44
    : node.kind === "start" || node.kind === "end"
      ? 28
      : 32;
}

// Labels sit below their nodes. Vertical lines pause through that label band,
// rather than crossing text; horizontal decision routes remain explicit.
function curved(source: ProjectNode, target: ProjectNode): boolean {
  return (
    source.kind === "parallel" ||
    target.kind === "join" ||
    (source.kind === "join" && Math.abs(source.x - target.x) > 16)
  );
}

function connection(source: ProjectNode, target: ProjectNode): string {
  const from = radius(source);
  const to = radius(target);
  const direction = target.x >= source.x ? 1 : -1;
  if (curved(source, target)) {
    const y1 = source.y + from;
    const y2 = target.y - to;
    const bend = Math.max(24, (y2 - y1) / 2);
    return `M ${source.x} ${y1} C ${source.x} ${y1 + bend} ${target.x} ${y2 - bend} ${target.x} ${y2}`;
  }
  if (source.kind === "decision" && Math.abs(source.y - target.y) < 100) {
    return `M ${source.x + from * direction} ${source.y} L ${target.x - to * direction} ${target.y}`;
  }
  if (target.kind === "end" && Math.abs(source.x - target.x) > 100) {
    if (source.y > target.y - 250) {
      const bendX = target.x;
      const bendY = source.y;
      return `M ${source.x + from * direction} ${source.y} H ${bendX - direction * 44} Q ${bendX} ${bendY} ${bendX} ${bendY + 44} V ${target.y - to}`;
    }
    const below = source.y + 90;
    const bendY = target.y - 84;
    return `M ${source.x} ${source.y + from} V ${source.y + 40} M ${source.x} ${below} V ${bendY - 32} Q ${source.x} ${bendY} ${source.x + direction * 32} ${bendY} H ${target.x - direction * 44} Q ${target.x} ${bendY} ${target.x} ${bendY + 44} V ${target.y - to}`;
  }
  const labelBottom = source.y + (source.kind === "start" ? 61 : 90);
  if (target.y - to > labelBottom + 5 && Math.abs(source.x - target.x) < 16) {
    return `M ${source.x} ${source.y + from} V ${source.y + from + 7} M ${source.x} ${labelBottom} V ${target.y - to}`;
  }
  const side = source.x + direction * (from + 100);
  const before = target.y - to - 24;
  return `M ${source.x + direction * from} ${source.y} H ${side} V ${before} H ${target.x} V ${target.y - to}`;
}

function TimerIcon() {
  return (
    <svg width="30" height="30" viewBox="0 0 30 30" aria-hidden="true">
      <circle
        cx="15"
        cy="17"
        r="10"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
      />
      <path
        d="M11 3h8M15 7V3m0 7v8l5 3"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}

function HttpIcon() {
  return (
    <svg width="30" height="30" viewBox="0 0 30 30" aria-hidden="true">
      <circle
        cx="15"
        cy="15"
        r="11"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
      />
      <path
        d="M4 15h22M15 4c4 3.5 4 18.5 0 22M15 4c-4 3.5-4 18.5 0 22"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
      />
    </svg>
  );
}

function BarIcon({ fork }: { fork: boolean }) {
  return (
    <svg width="30" height="30" viewBox="0 0 30 30" aria-hidden="true">
      <path
        d={
          fork
            ? "M15 4v7M15 11L7 21M15 11l8 10M5 26h20"
            : "M5 4h20M7 9l8 10M23 9L15 19M15 19v7"
        }
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}

type DragState = {
  mode: "move" | "marquee";
  pointerId: number;
  origin: Point;
  current: Point;
  ids: string[];
  /** Node under the pointer when a move gesture started. */
  anchorId?: string;
  moved: boolean;
  shift: boolean;
};

export default function WorkflowCanvas({
  title = "PURCHASE REQUISITION",
  contextLabel = "Local sample",
  document,
  selectedId,
  selectedIds: selectedIdsProp,
  onSelect,
  onToggleSelect,
  onSelectMany,
  onMove,
  onMoveMany,
  nodeStates,
  issueNodes,
  paletteDropTargetId = null,
  paletteDropValid = false,
  paletteDropActive = false,
  connectors,
  onAutoLayout,
}: CanvasProps) {
  const viewport = useRef<HTMLDivElement>(null);
  const world = useRef<HTMLDivElement>(null);
  const dragRef = useRef<DragState | null>(null);
  const panRef = useRef<PanState | null>(null);
  const spaceRef = useRef(false);
  const [zoom, setZoom] = useState(1);
  const [drag, setDrag] = useState<DragState | null>(null);
  const [spaceDown, setSpaceDown] = useState(false);
  const [panning, setPanning] = useState(false);
  const [scroll, setScroll] = useState({ left: 0, top: 0 });
  const [viewportSize, setViewportSize] = useState({ width: 1, height: 1 });
  const markerId = `workflow-arrow-${useId().replace(/:/g, "")}`;
  const selectedIds =
    selectedIdsProp && selectedIdsProp.length > 0
      ? selectedIdsProp
      : [selectedId];
  const selectedSet = new Set(selectedIds);

  const applyScroll = useCallback(
    (left: number, top: number) => {
      const area = viewport.current;
      if (!area) return;
      const next = clampScroll(
        left,
        top,
        { width: area.clientWidth, height: area.clientHeight },
        zoom,
      );
      area.scrollTo?.({ left: next.left, top: next.top });
      setScroll(next);
    },
    [zoom],
  );

  const fit = useCallback(() => {
    const area = viewport.current;
    if (!area || area.clientWidth < 1 || area.clientHeight < 1) return;
    const size = { width: area.clientWidth, height: area.clientHeight };
    const bounds = contentBounds(document.nodes);
    const nextZoom = fitZoom(size, bounds);
    setZoom(nextZoom);
    const nextScroll = scrollToCenterBounds(size, bounds, nextZoom);
    // scroll after layout updates to the new scaled size
    requestAnimationFrame(() => {
      area.scrollTo?.({ left: nextScroll.left, top: nextScroll.top });
      setScroll(nextScroll);
    });
  }, [document.nodes]);

  const setZoomCentered = useCallback(
    (nextZoom: number, cursor?: { x: number; y: number }) => {
      const area = viewport.current;
      if (!area) {
        setZoom(clampZoom(nextZoom));
        return;
      }
      const size = { width: area.clientWidth, height: area.clientHeight };
      const point = cursor ?? { x: size.width / 2, y: size.height / 2 };
      const next = zoomTowardCursor(
        zoom,
        nextZoom,
        point,
        { left: area.scrollLeft, top: area.scrollTop },
        size,
      );
      setZoom(next.zoom);
      requestAnimationFrame(() => {
        area.scrollTo?.({ left: next.left, top: next.top });
        setScroll({ left: next.left, top: next.top });
      });
    },
    [zoom],
  );

  useEffect(() => {
    fit();
    const element = viewport.current;
    if (!element) return;
    const syncSize = () => {
      setViewportSize({
        width: element.clientWidth,
        height: element.clientHeight,
      });
      setScroll({ left: element.scrollLeft, top: element.scrollTop });
    };
    syncSize();
    if (typeof ResizeObserver !== "undefined") {
      const observer = new ResizeObserver(syncSize);
      observer.observe(element);
      return () => observer.disconnect();
    }
    window.addEventListener("resize", syncSize);
    return () => window.removeEventListener("resize", syncSize);
    // Initial fit only once on mount; later Fit is user-driven.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mount-only fit
  }, []);

  useEffect(() => {
    function isTypingTarget(target: EventTarget | null): boolean {
      if (!(target instanceof HTMLElement)) return false;
      return (
        target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA" ||
        target.isContentEditable
      );
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.code !== "Space" && event.key !== " ") return;
      if (event.repeat || isTypingTarget(event.target)) return;
      event.preventDefault();
      spaceRef.current = true;
      setSpaceDown(true);
    }
    function onKeyUp(event: KeyboardEvent) {
      if (event.code !== "Space" && event.key !== " ") return;
      spaceRef.current = false;
      setSpaceDown(false);
    }
    function onBlur() {
      spaceRef.current = false;
      setSpaceDown(false);
    }
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, []);

  useEffect(() => {
    const area = viewport.current;
    if (!area) return;
    function onWheel(event: WheelEvent) {
      event.preventDefault();
      const box = area!.getBoundingClientRect();
      const nextZoom = zoomAfterWheel(zoom, event.deltaY);
      setZoomCentered(nextZoom, {
        x: event.clientX - box.left,
        y: event.clientY - box.top,
      });
    }
    area.addEventListener("wheel", onWheel, { passive: false });
    return () => area.removeEventListener("wheel", onWheel);
  }, [setZoomCentered, zoom]);

  useEffect(() => {
    if (!connectors) return;
    function onKey(event: KeyboardEvent) {
      if (!connectors?.selectedEdgeId) return;
      if (event.key !== "Delete" && event.key !== "Backspace") return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      )
        return;
      event.preventDefault();
      const result = deleteConnector(document, connectors.selectedEdgeId);
      if (!result.ok) {
        connectors.onConnectError(result.message);
        return;
      }
      connectors.onDocumentEdit(
        result.document,
        result.selectedId,
        "Connector deleted.",
      );
      connectors.onSelectEdge(null);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [connectors, document]);

  const stateOf = (id: string): CanvasNodeState | undefined =>
    nodeStates && Object.hasOwn(nodeStates, id) ? nodeStates[id] : undefined;

  const previewDelta =
    drag?.mode === "move"
      ? clampGroupDelta(
          document.nodes,
          drag.ids,
          drag.current.x - drag.origin.x,
          drag.current.y - drag.origin.y,
        )
      : { dx: 0, dy: 0 };
  const displayNodes =
    previewDelta.dx !== 0 || previewDelta.dy !== 0
      ? document.nodes.map((node) =>
          drag!.ids.includes(node.id)
            ? {
                ...node,
                x: node.x + previewDelta.dx,
                y: node.y + previewDelta.dy,
              }
            : node,
        )
      : document.nodes;
  const nodeById = new Map(displayNodes.map((node) => [node.id, node]));

  const edges = document.edges.flatMap((edge: DesignerEdge) => {
    const source = nodeById.get(edge.source);
    const target = nodeById.get(edge.target);
    return source && target ? [{ edge, source, target }] : [];
  });

  const marquee =
    drag?.mode === "marquee" ? normalizeRect(drag.origin, drag.current) : null;

  function worldPoint(event: {
    clientX: number;
    clientY: number;
  }): Point | null {
    const element = world.current;
    if (!element) return null;
    return clientToWorld(
      event.clientX,
      event.clientY,
      element.getBoundingClientRect(),
      zoom,
    );
  }

  function commitMove(ids: string[], dx: number, dy: number) {
    const delta = clampGroupDelta(document.nodes, ids, dx, dy);
    if (delta.dx === 0 && delta.dy === 0) return;
    if (ids.length === 1) {
      onMove(ids[0]!, delta.dx, delta.dy);
      return;
    }
    if (onMoveMany) {
      onMoveMany(ids, delta.dx, delta.dy);
      return;
    }
    for (const id of ids) onMove(id, delta.dx, delta.dy);
  }

  function endPointer(event: React.PointerEvent) {
    if (panRef.current && panRef.current.pointerId === event.pointerId) {
      endPan(event);
      return;
    }
    const active = dragRef.current;
    if (!active || active.pointerId !== event.pointerId) return;
    dragRef.current = null;
    setDrag(null);
    try {
      (event.currentTarget as HTMLElement).releasePointerCapture?.(
        event.pointerId,
      );
    } catch {
      /* already released */
    }
    if (active.mode === "move") {
      const anchor = active.anchorId ?? active.ids[0];
      if (!active.moved) {
        if (anchor) {
          connectors?.onSelectEdge(null);
          if (active.shift && onToggleSelect) onToggleSelect(anchor);
          else onSelect(anchor);
        }
        return;
      }
      commitMove(
        active.ids,
        active.current.x - active.origin.x,
        active.current.y - active.origin.y,
      );
      // Keep editor multi-select aligned with the set that actually moved
      // (including single-node drags that started outside the prior selection).
      connectors?.onSelectEdge(null);
      if (active.ids.length > 1 && onSelectMany) {
        onSelectMany(active.ids, anchor ?? active.ids[active.ids.length - 1]);
      } else if (anchor) {
        onSelect(anchor);
      }
      return;
    }
    const rect = normalizeRect(active.origin, active.current);
    const thin =
      Math.abs(rect.x2 - rect.x1) < 2 && Math.abs(rect.y2 - rect.y1) < 2;
    if (thin) {
      if (!active.shift) {
        connectors?.onSelectEdge(null);
        onSelectMany?.([selectedId], selectedId);
      }
      return;
    }
    const hits = document.nodes
      .filter((node) => nodeIntersectsRect(node, radius(node), rect))
      .map((node) => node.id);
    connectors?.onSelectEdge(null);
    if (active.shift) {
      const merged = [...new Set([...selectedIds, ...hits])];
      onSelectMany?.(merged, hits.at(-1) ?? selectedId);
      return;
    }
    if (hits.length === 0) {
      onSelectMany?.([selectedId], selectedId);
      return;
    }
    onSelectMany?.(hits, hits[hits.length - 1]);
  }

  function onNodePointerDown(
    event: React.PointerEvent<HTMLButtonElement>,
    node: ProjectNode,
  ) {
    if (event.button === 1 || (event.button === 0 && spaceRef.current)) {
      beginPan(event, event.currentTarget);
      return;
    }
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.focus();
    const point = worldPoint(event);
    if (!point) return;
    const ids = selectedSet.has(node.id)
      ? [...selectedIds]
      : event.shiftKey && onToggleSelect
        ? [...new Set([...selectedIds, node.id])]
        : [node.id];
    const next: DragState = {
      mode: "move",
      pointerId: event.pointerId,
      origin: point,
      current: point,
      ids,
      anchorId: node.id,
      moved: false,
      shift: event.shiftKey,
    };
    dragRef.current = next;
    setDrag(next);
    event.currentTarget.setPointerCapture?.(event.pointerId);
  }

  function beginPan(event: React.PointerEvent, target: HTMLElement) {
    const area = viewport.current;
    if (!area) return;
    event.preventDefault();
    event.stopPropagation();
    const next: PanState = {
      pointerId: event.pointerId,
      originX: event.clientX,
      originY: event.clientY,
      scrollLeft: area.scrollLeft,
      scrollTop: area.scrollTop,
    };
    panRef.current = next;
    setPanning(true);
    target.setPointerCapture?.(event.pointerId);
  }

  function onWorldPointerDown(event: React.PointerEvent<HTMLDivElement>) {
    const middle = event.button === 1;
    const spacePan = event.button === 0 && spaceRef.current;
    if (middle || spacePan) {
      beginPan(event, event.currentTarget);
      return;
    }
    if (event.button !== 0) return;
    if ((event.target as HTMLElement).closest(".canvas-node")) return;
    if ((event.target as HTMLElement).closest(".canvas-port")) return;
    const point = worldPoint(event);
    if (!point) return;
    const next: DragState = {
      mode: "marquee",
      pointerId: event.pointerId,
      origin: point,
      current: point,
      ids: [],
      moved: false,
      shift: event.shiftKey,
    };
    dragRef.current = next;
    setDrag(next);
    event.currentTarget.setPointerCapture?.(event.pointerId);
  }

  function onPointerMove(event: React.PointerEvent) {
    const pan = panRef.current;
    if (pan && pan.pointerId === event.pointerId) {
      const dx = event.clientX - pan.originX;
      const dy = event.clientY - pan.originY;
      applyScroll(pan.scrollLeft - dx, pan.scrollTop - dy);
      return;
    }
    const active = dragRef.current;
    if (!active || active.pointerId !== event.pointerId) return;
    const point = worldPoint(event);
    if (!point) return;
    const moved =
      active.moved ||
      Math.hypot(point.x - active.origin.x, point.y - active.origin.y) >=
        DRAG_THRESHOLD;
    const next = { ...active, current: point, moved };
    dragRef.current = next;
    setDrag(next);
  }

  function endPan(event: React.PointerEvent) {
    const pan = panRef.current;
    if (!pan || pan.pointerId !== event.pointerId) return;
    panRef.current = null;
    setPanning(false);
    try {
      (event.currentTarget as HTMLElement).releasePointerCapture?.(
        event.pointerId,
      );
    } catch {
      /* already released */
    }
  }

  return (
    <section
      className="workflow-canvas"
      aria-label="Workflow canvas"
      data-palette-drop-active={paletteDropActive ? "true" : undefined}
      data-palette-drop-valid={
        paletteDropActive ? (paletteDropValid ? "true" : "false") : undefined
      }
    >
      <p id="canvas-keyboard-help" className="canvas-sr-only">
        Select a step to edit its properties. Shift-click or drag a marquee to
        select many. Drag selection to reposition; edges update live. When a
        step is focused, use arrow keys to nudge the selection, or Shift and an
        arrow key for a larger move. Hold Space and drag, or drag with the
        middle mouse button, to pan. Use the mouse wheel or zoom controls to
        zoom; Fit frames the workflow content. Auto layout rearranges steps by
        layer while keeping branches and fork/join structure; use Undo to
        restore previous positions. The minimap pans on click and fits on
        double-click. Drag from an output port to an input port to connect or
        rewire; press Escape to cancel a draft connector; select a connector and
        press Delete to remove it when allowed. Drag Activity palette cards onto
        the canvas to insert at the drop point; press Escape to cancel.
        Ctrl/Cmd+C copies the selection, V pastes an offset clone with remapped
        ids, and D duplicates. Use the workflow outline for a text alternative.
      </p>
      <div
        className={`canvas-viewport ${spaceDown || panning ? "canvas-viewport-pan" : ""} ${panning ? "canvas-viewport-panning" : ""}`}
        ref={viewport}
        data-canvas-zoom={String(zoom)}
        data-testid="canvas-viewport"
        data-space-pan={spaceDown ? "true" : undefined}
        data-panning={panning ? "true" : undefined}
        onScroll={(event) => {
          const target = event.currentTarget;
          setScroll({ left: target.scrollLeft, top: target.scrollTop });
        }}
        onAuxClick={(event) => {
          // Suppress middle-click autoscroll chrome while using middle-drag pan.
          if (event.button === 1) event.preventDefault();
        }}
      >
        <div
          className="canvas-scaled-space"
          style={{ width: WIDTH * zoom, height: HEIGHT * zoom }}
        >
          <div
            className={`canvas-world ${drag?.mode === "marquee" ? "canvas-world-marquee" : ""} ${drag?.mode === "move" ? "canvas-world-dragging" : ""}`}
            ref={world}
            style={{ transform: `scale(${zoom})` }}
            onPointerDown={onWorldPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={endPointer}
            onPointerCancel={endPointer}
          >
            <div className="canvas-caption">
              <span>{title}</span>
              <span className="canvas-step-count">
                {document.nodes.length} steps · {contextLabel}
              </span>
            </div>
            <svg
              className="canvas-connections"
              width={WIDTH}
              height={HEIGHT}
              viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
              aria-label="Workflow connections"
              role="img"
            >
              <title>
                Directional workflow connections, including Approved and
                Rejected decision paths
              </title>
              <defs>
                <marker
                  id={markerId}
                  markerWidth="8"
                  markerHeight="8"
                  refX="7"
                  refY="4"
                  orient="auto"
                  markerUnits="userSpaceOnUse"
                >
                  <path
                    d="M1 1L7 4L1 7"
                    fill="none"
                    stroke="#a9bfc7"
                    strokeWidth="1.8"
                  />
                </marker>
              </defs>
              {edges.map(({ edge, source, target }) => {
                const taken =
                  source.kind === "decision" &&
                  edge.label !== undefined &&
                  stateOf(source.id)?.routePort === edge.label;
                const selected = connectors?.selectedEdgeId === edge.id;
                return (
                  <g
                    key={edge.id}
                    data-edge-id={edge.id}
                    data-route-taken={taken ? "true" : undefined}
                    data-edge-selected={selected ? "true" : undefined}
                  >
                    <path
                      d={connection(source, target)}
                      fill="none"
                      stroke={
                        selected ? "#087f89" : taken ? "#087f89" : "#a9bfc7"
                      }
                      strokeWidth={selected || taken ? 4 : 2}
                      markerEnd={`url(#${markerId})`}
                    />
                    <title>
                      {source.label} → {target.label}
                      {edge.label ? `: ${edge.label}` : ""}
                    </title>
                  </g>
                );
              })}
            </svg>
            {edges
              .filter(({ edge }) => edge.label)
              .map(({ edge, source, target }) => {
                const taken =
                  source.kind === "decision" &&
                  stateOf(source.id)?.routePort === edge.label;
                return (
                  <span
                    key={edge.id}
                    className={`canvas-branch-label ${edge.label === "Rejected" ? "canvas-branch-rejected" : ""} ${taken ? "canvas-branch-taken" : ""}`}
                    data-route-taken={taken ? "true" : undefined}
                    style={{
                      left: (source.x + target.x) / 2,
                      top: curved(source, target)
                        ? (source.y + target.y) / 2 - 24
                        : Math.min(source.y, target.y) - 38,
                    }}
                  >
                    {edge.label}
                    {taken ? " · taken" : ""}
                  </span>
                );
              })}
            {displayNodes.map((node) => {
              const eventNode = node.kind === "start" || node.kind === "end";
              const size = radius(node) * 2;
              const run = stateOf(node.id);
              const issues = issueNodes?.[node.id] ?? 0;
              const isSelected = selectedSet.has(node.id);
              return (
                <div className="canvas-node-group" key={node.id}>
                  <button
                    type="button"
                    className={`canvas-node canvas-node-${node.kind} ${isSelected ? "canvas-node-selected" : ""} ${run ? `canvas-run-${run.state}` : ""} ${issues ? "canvas-node-issue" : ""} ${paletteDropTargetId === node.id ? (paletteDropValid ? "canvas-node-drop-valid" : "canvas-node-drop-invalid") : ""}`}
                    data-run-state={run?.state}
                    data-issue-count={issues || undefined}
                    data-node-id={node.id}
                    data-palette-drop-target={
                      paletteDropTargetId === node.id ? "true" : undefined
                    }
                    data-palette-drop-valid={
                      paletteDropTargetId === node.id
                        ? paletteDropValid
                          ? "true"
                          : "false"
                        : undefined
                    }
                    style={{
                      left: node.x,
                      top: node.y,
                      width: size,
                      height: size,
                    }}
                    aria-label={`Select ${node.label}`}
                    aria-pressed={isSelected}
                    aria-describedby="canvas-keyboard-help"
                    title={`${node.label} · ${node.kind}`}
                    onClick={(clickEvent) => {
                      // Mouse selection completes on pointer up so a drag does
                      // not also fire a select. Keyboard activation (Enter /
                      // Space) synthesizes click with detail 0 only.
                      if (dragRef.current?.moved) {
                        clickEvent.preventDefault();
                        clickEvent.stopPropagation();
                        return;
                      }
                      if (clickEvent.detail === 0) {
                        connectors?.onSelectEdge(null);
                        if (clickEvent.shiftKey && onToggleSelect)
                          onToggleSelect(node.id);
                        else onSelect(node.id);
                      }
                    }}
                    onPointerDown={(pointerEvent) =>
                      onNodePointerDown(pointerEvent, node)
                    }
                    onPointerMove={onPointerMove}
                    onPointerUp={endPointer}
                    onPointerCancel={endPointer}
                    onKeyDown={(keyEvent) => {
                      const amount = keyEvent.shiftKey ? 40 : 20;
                      const movement: Record<string, [number, number]> = {
                        ArrowUp: [0, -amount],
                        ArrowDown: [0, amount],
                        ArrowLeft: [-amount, 0],
                        ArrowRight: [amount, 0],
                      };
                      if (
                        movement[keyEvent.key] &&
                        !keyEvent.ctrlKey &&
                        !keyEvent.metaKey &&
                        !keyEvent.altKey
                      ) {
                        keyEvent.preventDefault();
                        connectors?.onSelectEdge(null);
                        const [dx, dy] = movement[keyEvent.key];
                        const ids = selectedSet.has(node.id)
                          ? [...selectedIds]
                          : [node.id];
                        if (!selectedSet.has(node.id)) onSelect(node.id);
                        commitMove(ids, dx, dy);
                      }
                    }}
                  >
                    {ASSETS[node.kind] ? (
                      <img
                        src={ASSETS[node.kind]}
                        alt=""
                        width={
                          node.kind === "decision"
                            ? 88
                            : node.kind === "start"
                              ? 23
                              : 34
                        }
                        height={
                          node.kind === "decision"
                            ? 88
                            : node.kind === "start"
                              ? 28
                              : 34
                        }
                        draggable="false"
                      />
                    ) : node.kind === "end" ? (
                      <span className="canvas-end-square" />
                    ) : node.kind === "http" ||
                      node.kind === "sql" ||
                      node.kind === "json_map" ||
                      node.kind === "sql_execute" ||
                      node.kind === "blob_get" ||
                      node.kind === "blob_put" ? (
                      <HttpIcon />
                    ) : node.kind === "parallel" || node.kind === "join" ? (
                      <BarIcon fork={node.kind === "parallel"} />
                    ) : (
                      <TimerIcon />
                    )}
                  </button>
                  <div
                    className={`canvas-node-label ${eventNode ? "canvas-event-label" : ""}`}
                    style={{
                      left: node.x - 108,
                      top:
                        node.y +
                        (node.kind === "decision" ? 58 : eventNode ? 38 : 44),
                    }}
                  >
                    <span title={node.label}>{node.label}</span>
                    {!eventNode && node.description && (
                      <small title={node.description}>{node.description}</small>
                    )}
                    {run && (
                      <em
                        className={`canvas-run-badge canvas-run-badge-${run.state}`}
                      >
                        {run.state.replace("_", " ")}
                        {run.routePort ? ` · ${run.routePort}` : ""}
                        {run.skipReason
                          ? ` · ${run.skipReason.replace(/_/g, " ")}`
                          : ""}
                      </em>
                    )}
                    {issues > 0 && (
                      <em className="canvas-issue-badge">
                        {issues} validation issue{issues === 1 ? "" : "s"}
                      </em>
                    )}
                  </div>
                </div>
              );
            })}
            {marquee && (
              <div
                className="canvas-marquee"
                data-testid="canvas-marquee"
                style={{
                  left: marquee.x1,
                  top: marquee.y1,
                  width: marquee.x2 - marquee.x1,
                  height: marquee.y2 - marquee.y1,
                }}
              />
            )}
            {connectors && (
              <CanvasConnectLayer
                document={document}
                zoom={zoom}
                selectedEdgeId={connectors.selectedEdgeId}
                worldRef={world}
                onSelectEdge={connectors.onSelectEdge}
                onDocumentEdit={connectors.onDocumentEdit}
                onConnectError={connectors.onConnectError}
              />
            )}
          </div>
        </div>
      </div>
      <div className="canvas-controls" aria-label="Canvas view controls">
        <button
          type="button"
          aria-label="Zoom out"
          disabled={zoom <= ZOOM_MIN}
          onClick={() => setZoomCentered(roundZoom(zoom - ZOOM_STEP))}
        >
          −
        </button>
        <output aria-label="Canvas zoom">{Math.round(zoom * 100)}%</output>
        <button
          type="button"
          aria-label="Zoom in"
          disabled={zoom >= ZOOM_MAX}
          onClick={() => setZoomCentered(roundZoom(zoom + ZOOM_STEP))}
        >
          +
        </button>
        <span className="canvas-control-divider" />
        <button type="button" onClick={fit} aria-label="Fit workflow">
          Fit <span aria-hidden="true">⌗</span>
        </button>
        {onAutoLayout && (
          <button
            type="button"
            onClick={onAutoLayout}
            aria-label="Auto layout workflow"
            title="Layered layout · Undo restores positions"
          >
            Auto layout
          </button>
        )}
      </div>
      <CanvasMinimap
        document={{ nodes: displayNodes, edges: document.edges }}
        selectedIds={selectedSet}
        zoom={zoom}
        scrollLeft={scroll.left}
        scrollTop={scroll.top}
        viewportWidth={viewportSize.width}
        viewportHeight={viewportSize.height}
        onPanTo={applyScroll}
        onFit={fit}
      />
    </section>
  );
}
