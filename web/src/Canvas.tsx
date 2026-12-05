import { useCallback, useEffect, useId, useRef, useState } from "react";
import type {
  DesignerEdge,
  ProjectDocument,
  ProjectNode,
  VisualKind,
} from "./model";
import type { NodeProgressState } from "./graph-contract";
import CanvasConnectLayer from "./CanvasConnectLayer";
import { deleteConnector } from "./canvas-connect";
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
  onSelect: (id: string) => void;
  onMove: (id: string, dx: number, dy: number) => void;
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
}

const WIDTH = 1170;
const HEIGHT = 824;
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

export default function WorkflowCanvas({
  title = "PURCHASE REQUISITION",
  contextLabel = "Local sample",
  document,
  selectedId,
  onSelect,
  onMove,
  nodeStates,
  issueNodes,
  paletteDropTargetId = null,
  paletteDropValid = false,
  paletteDropActive = false,
  connectors,
}: CanvasProps) {
  const viewport = useRef<HTMLDivElement>(null);
  const world = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  const markerId = `workflow-arrow-${useId().replace(/:/g, "")}`;
  const fit = useCallback(() => {
    const area = viewport.current;
    if (!area || area.clientWidth < 1 || area.clientHeight < 1) return;
    setZoom(
      Math.max(
        0.25,
        Math.min(1, area.clientWidth / WIDTH, area.clientHeight / HEIGHT),
      ),
    );
    area.scrollTo?.({ left: 0, top: 0 });
  }, []);

  useEffect(() => {
    fit();
    const element = viewport.current;
    if (!element) return;
    if (typeof ResizeObserver !== "undefined") {
      const observer = new ResizeObserver(fit);
      observer.observe(element);
      return () => observer.disconnect();
    }
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [fit]);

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
  const edges = document.edges.flatMap((edge: DesignerEdge) => {
    const source = document.nodes.find((node) => node.id === edge.source);
    const target = document.nodes.find((node) => node.id === edge.target);
    return source && target ? [{ edge, source, target }] : [];
  });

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
        Select a step to edit its properties. When a step is focused, use arrow
        keys to move it, or Shift and an arrow key for a larger move. Drag from
        an output port to an input port to connect or rewire; select a
        connector and press Delete to remove it when allowed. Drag Activity
        palette cards onto the canvas to insert at the drop point; press Escape
        to cancel. Use the workflow outline for a text alternative.
      </p>
      <div
        className="canvas-viewport"
        ref={viewport}
        data-canvas-zoom={String(zoom)}
        data-testid="canvas-viewport"
      >
        <div
          className="canvas-scaled-space"
          style={{ width: WIDTH * zoom, height: HEIGHT * zoom }}
        >
          <div
            className="canvas-world"
            ref={world}
            style={{ transform: `scale(${zoom})` }}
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
            {document.nodes.map((node) => {
              const event = node.kind === "start" || node.kind === "end";
              const size = radius(node) * 2;
              const run = stateOf(node.id);
              const issues = issueNodes?.[node.id] ?? 0;
              return (
                <div className="canvas-node-group" key={node.id}>
                  <button
                    type="button"
                    className={`canvas-node canvas-node-${node.kind} ${selectedId === node.id ? "canvas-node-selected" : ""} ${run ? `canvas-run-${run.state}` : ""} ${issues ? "canvas-node-issue" : ""} ${paletteDropTargetId === node.id ? (paletteDropValid ? "canvas-node-drop-valid" : "canvas-node-drop-invalid") : ""}`}
                    data-run-state={run?.state}
                    data-issue-count={issues || undefined}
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
                    aria-pressed={selectedId === node.id}
                    aria-describedby="canvas-keyboard-help"
                    title={`${node.label} · ${node.kind}`}
                    onClick={() => {
                      connectors?.onSelectEdge(null);
                      onSelect(node.id);
                    }}
                    onKeyDown={(event) => {
                      const amount = event.shiftKey ? 40 : 20;
                      const movement: Record<string, [number, number]> = {
                        ArrowUp: [0, -amount],
                        ArrowDown: [0, amount],
                        ArrowLeft: [-amount, 0],
                        ArrowRight: [amount, 0],
                      };
                      if (
                        movement[event.key] &&
                        !event.ctrlKey &&
                        !event.metaKey &&
                        !event.altKey
                      ) {
                        event.preventDefault();
                        connectors?.onSelectEdge(null);
                        onSelect(node.id);
                        const [dx, dy] = movement[event.key];
                        onMove(node.id, dx, dy);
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
                    ) : node.kind === "http" ? (
                      <HttpIcon />
                    ) : node.kind === "parallel" || node.kind === "join" ? (
                      <BarIcon fork={node.kind === "parallel"} />
                    ) : (
                      <TimerIcon />
                    )}
                  </button>
                  <div
                    className={`canvas-node-label ${event ? "canvas-event-label" : ""}`}
                    style={{
                      left: node.x - 108,
                      top:
                        node.y +
                        (node.kind === "decision" ? 58 : event ? 38 : 44),
                    }}
                  >
                    <span title={node.label}>{node.label}</span>
                    {!event && node.description && (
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
          disabled={zoom <= 0.25}
          onClick={() => setZoom((value) => Math.max(0.25, value - 0.1))}
        >
          −
        </button>
        <output aria-label="Canvas zoom">{Math.round(zoom * 100)}%</output>
        <button
          type="button"
          aria-label="Zoom in"
          disabled={zoom >= 1.5}
          onClick={() => setZoom((value) => Math.min(1.5, value + 0.1))}
        >
          +
        </button>
        <span className="canvas-control-divider" />
        <button type="button" onClick={fit} aria-label="Fit workflow">
          Fit <span aria-hidden="true">⌗</span>
        </button>
      </div>
      <button
        type="button"
        className="canvas-minimap"
        aria-label="Fit workflow using minimap"
        onClick={fit}
        title="Fit workflow"
      >
        <svg
          width="116"
          height="82"
          viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
          aria-hidden="true"
        >
          {edges.map(({ edge, source, target }) => (
            <path
              key={edge.id}
              d={`M${source.x} ${source.y} L${target.x} ${target.y}`}
              fill="none"
              stroke="#a9bfc7"
              strokeWidth="12"
            />
          ))}
          {document.nodes.map((node) => (
            <rect
              key={node.id}
              x={node.x - 30}
              y={node.y - 30}
              width="60"
              height="60"
              rx="8"
              fill={selectedId === node.id ? "#087f89" : "#55b4bd"}
            />
          ))}
        </svg>
      </button>
    </section>
  );
}
