/**
 * Port handles, draft connector, edge hit targets, and rewire endpoints.
 * Keeps pointer capture local so palette drop / node move siblings can own
 * their gestures without sharing connect state.
 */
import { useEffect, useRef, useState } from "react";
import type { DesignerEdge, ProjectDocument } from "./model";
import {
  AUTO_CONNECT_RADIUS,
  completeConnectorDrop,
  defaultTargetPort,
  findNearestValidPort,
  portAnchors,
  type PortAnchor,
  type PortRef,
} from "./canvas-connect";

export type ConnectorDraft = {
  sourceId: string;
  sourcePort: string;
  replaceEdgeId?: string;
  x: number;
  y: number;
  snap: PortAnchor | null;
};

export type CanvasConnectLayerProps = {
  document: ProjectDocument;
  zoom: number;
  selectedEdgeId: string | null;
  worldRef: React.RefObject<HTMLDivElement | null>;
  onSelectEdge: (edgeId: string | null) => void;
  onDocumentEdit: (
    next: ProjectDocument,
    selectedId: string,
    notice?: string,
  ) => void;
  onConnectError: (message: string) => void;
};

function clientToWorld(
  world: HTMLDivElement,
  zoom: number,
  clientX: number,
  clientY: number,
): { x: number; y: number } {
  const box = world.getBoundingClientRect();
  return {
    x: (clientX - box.left) / zoom,
    y: (clientY - box.top) / zoom,
  };
}

function endpointNear(
  edge: DesignerEdge,
  document: ProjectDocument,
  end: "source" | "target",
): { x: number; y: number } | null {
  const anchors = portAnchors(document);
  if (end === "source") {
    const source = document.nodes.find((node) => node.id === edge.source);
    if (!source) return null;
    const port =
      source.kind === "decision" || source.kind === "parallel"
        ? (edge.label ?? "out")
        : "out";
    return (
      anchors.find(
        (item) =>
          item.nodeId === edge.source &&
          item.side === "out" &&
          item.port === port,
      ) ?? { x: source.x, y: source.y + 32 }
    );
  }
  const target = document.nodes.find((node) => node.id === edge.target);
  if (!target) return null;
  const port = edge.targetPort ?? "in";
  return (
    anchors.find(
      (item) =>
        item.nodeId === edge.target &&
        item.side === "in" &&
        item.port === port,
    ) ?? { x: target.x, y: target.y - 32 }
  );
}

export default function CanvasConnectLayer({
  document,
  zoom,
  selectedEdgeId,
  worldRef,
  onSelectEdge,
  onDocumentEdit,
  onConnectError,
}: CanvasConnectLayerProps) {
  const [draft, setDraft] = useState<ConnectorDraft | null>(null);
  const draftRef = useRef<ConnectorDraft | null>(null);
  draftRef.current = draft;

  useEffect(() => {
    if (!draft) return;
    function onMove(event: PointerEvent) {
      const world = worldRef.current;
      const current = draftRef.current;
      if (!world || !current) return;
      const point = clientToWorld(world, zoom, event.clientX, event.clientY);
      const from: PortRef = {
        nodeId: current.sourceId,
        port: current.sourcePort,
        side: "out",
      };
      const snap = findNearestValidPort(
        document,
        from,
        point.x,
        point.y,
        AUTO_CONNECT_RADIUS,
        current.replaceEdgeId,
      );
      setDraft({ ...current, x: point.x, y: point.y, snap });
    }
    function onUp(event: PointerEvent) {
      const world = worldRef.current;
      const current = draftRef.current;
      setDraft(null);
      if (!world || !current) return;
      const point = clientToWorld(world, zoom, event.clientX, event.clientY);
      const from: PortRef = {
        nodeId: current.sourceId,
        port: current.sourcePort,
        side: "out",
      };
      const snap =
        current.snap ??
        findNearestValidPort(
          document,
          from,
          point.x,
          point.y,
          AUTO_CONNECT_RADIUS,
          current.replaceEdgeId,
        );
      // Release away from a valid neighbor cancels quietly (not an error).
      if (!snap) return;
      const targetPort =
        snap.port ||
        defaultTargetPort(
          document,
          current.sourceId,
          current.sourcePort,
          snap.nodeId,
        );
      const result = completeConnectorDrop(
        document,
        {
          sourceId: current.sourceId,
          sourcePort: current.sourcePort,
          replaceEdgeId: current.replaceEdgeId,
        },
        snap.nodeId,
        targetPort,
      );
      if (!result.ok) {
        onConnectError(result.message);
        return;
      }
      onDocumentEdit(
        result.document,
        result.selectedId,
        current.replaceEdgeId ? "Connector rewired." : "Connector created.",
      );
      onSelectEdge(null);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setDraft(null);
    }
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [
    draft,
    document,
    onConnectError,
    onDocumentEdit,
    onSelectEdge,
    worldRef,
    zoom,
  ]);

  const anchors = portAnchors(document);
  const sourceAnchor = draft
    ? anchors.find(
        (item) =>
          item.nodeId === draft.sourceId &&
          item.side === "out" &&
          item.port === draft.sourcePort,
      )
    : null;

  function beginFromPort(
    event: React.PointerEvent,
    anchor: PortAnchor,
  ) {
    event.preventDefault();
    event.stopPropagation();
    const world = worldRef.current;
    if (!world || anchor.side !== "out") return;
    const point = clientToWorld(world, zoom, event.clientX, event.clientY);
    const existing = document.edges.find((edge) => {
      if (edge.source !== anchor.nodeId) return false;
      const source = document.nodes.find((node) => node.id === edge.source);
      if (!source) return false;
      if (source.kind === "decision" || source.kind === "parallel")
        return edge.label === anchor.port;
      return true;
    });
    setDraft({
      sourceId: anchor.nodeId,
      sourcePort: anchor.port,
      replaceEdgeId: existing?.id,
      x: point.x,
      y: point.y,
      snap: null,
    });
    onSelectEdge(null);
  }

  return (
    <div className="canvas-connect-layer">
      <svg
        className="canvas-connect-overlay"
        width={1170}
        height={824}
        viewBox="0 0 1170 824"
      >
        {document.edges.map((edge) => (
          <path
            key={`hit-${edge.id}`}
            className={`canvas-edge-hit ${selectedEdgeId === edge.id ? "canvas-edge-hit-selected" : ""}`}
            data-edge-id={edge.id}
            d={hitPath(document, edge)}
            fill="none"
            stroke="transparent"
            strokeWidth={14}
            onPointerDown={(event) => {
              event.preventDefault();
              event.stopPropagation();
              onSelectEdge(edge.id);
            }}
          />
        ))}
        {draft && sourceAnchor && (
          <path
            className="canvas-connect-draft"
            d={`M ${sourceAnchor.x} ${sourceAnchor.y} L ${draft.snap?.x ?? draft.x} ${draft.snap?.y ?? draft.y}`}
            fill="none"
            stroke={draft.snap ? "#087f89" : "#5b7c88"}
            strokeWidth={2}
            strokeDasharray="6 4"
          />
        )}
      </svg>
      {anchors.map((anchor) => (
        <button
          key={`${anchor.side}-${anchor.nodeId}-${anchor.port}`}
          type="button"
          className={`canvas-port canvas-port-${anchor.side} ${
            draft?.snap?.nodeId === anchor.nodeId &&
            draft.snap.port === anchor.port
              ? "canvas-port-snap"
              : ""
          }`}
          style={{ left: anchor.x, top: anchor.y }}
          aria-label={`${anchor.side === "out" ? "Output" : "Input"} port ${anchor.port} on ${anchor.node.label}`}
          title={anchor.port}
          onPointerDown={(event) => {
            if (anchor.side === "out") beginFromPort(event, anchor);
            else {
              event.preventDefault();
              event.stopPropagation();
            }
          }}
        />
      ))}
      {selectedEdgeId &&
        document.edges
          .filter((edge) => edge.id === selectedEdgeId)
          .map((edge) => {
            const target = endpointNear(edge, document, "target");
            if (!target) return null;
            return (
              <button
                key={`rewire-${edge.id}`}
                type="button"
                className="canvas-edge-endpoint"
                style={{ left: target.x, top: target.y }}
                aria-label={`Rewire connector from ${edge.source} to ${edge.target}`}
                title="Drag to rewire"
                onPointerDown={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  const world = worldRef.current;
                  if (!world) return;
                  const source = document.nodes.find(
                    (node) => node.id === edge.source,
                  );
                  if (!source) return;
                  const sourcePort =
                    source.kind === "decision" || source.kind === "parallel"
                      ? (edge.label ?? "out")
                      : "out";
                  const point = clientToWorld(
                    world,
                    zoom,
                    event.clientX,
                    event.clientY,
                  );
                  setDraft({
                    sourceId: edge.source,
                    sourcePort,
                    replaceEdgeId: edge.id,
                    x: point.x,
                    y: point.y,
                    snap: null,
                  });
                }}
              />
            );
          })}
    </div>
  );
}

function hitPath(document: ProjectDocument, edge: DesignerEdge): string {
  const source = document.nodes.find((node) => node.id === edge.source);
  const target = document.nodes.find((node) => node.id === edge.target);
  if (!source || !target) return "";
  return `M ${source.x} ${source.y} L ${target.x} ${target.y}`;
}
