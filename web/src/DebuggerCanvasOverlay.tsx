/**
 * Canvas overlay adapter for the Dev debugger panel.
 * Owns no Designer-core / Canvas paths — parents pass node id sets only.
 */
import type { DebugFrontier, DebugSnapshot } from "./debugger-api";

export type DebuggerCanvasOverlayProps = {
  snapshot: DebugSnapshot | null;
  breakpoints: string[];
  selectedNodeId?: string;
  onSelectNode?: (nodeId: string) => void;
  /** `graph.v1` serialized frontier; absent for sequential sessions. */
  frontier?: DebugFrontier | null;
};

function unique(ids: string[]): string[] {
  return [...new Set(ids.filter(Boolean))];
}

export default function DebuggerCanvasOverlay({
  snapshot,
  breakpoints,
  selectedNodeId = "",
  onSelectNode,
  frontier = null,
}: DebuggerCanvasOverlayProps) {
  const current = snapshot?.node_id ?? "";
  const completed = snapshot?.completed_nodes ?? [];
  const queued = frontier?.queued ?? [];
  const inFlight = frontier?.in_flight ?? [];
  const nodes = unique([
    current,
    ...queued,
    ...inFlight,
    ...breakpoints,
    ...completed,
    ...(selectedNodeId ? [selectedNodeId] : []),
  ]);

  if (!snapshot && breakpoints.length === 0) {
    return (
      <div className="nf-debugger-overlay" aria-label="Debugger canvas overlay">
        <p className="nf-debugger-muted">
          Start or reconnect a session to see the current node, breakpoints, and
          completed steps. This overlay does not edit the Designer canvas.
        </p>
      </div>
    );
  }

  return (
    <div className="nf-debugger-overlay" aria-label="Debugger canvas overlay">
      <div className="nf-debugger-overlay-legend" aria-hidden="true">
        <span data-kind="current">Current</span>
        {frontier && <span data-kind="queued">Queued</span>}
        {frontier && <span data-kind="in-flight">In flight</span>}
        <span data-kind="breakpoint">Breakpoint</span>
        <span data-kind="completed">Completed</span>
      </div>
      {snapshot && (
        <p className="nf-debugger-overlay-status" role="status">
          Runtime <strong>{snapshot.state}</strong> at{" "}
          <code>{snapshot.node_id}</code> · revision {snapshot.revision}
        </p>
      )}
      {frontier && (
        <p className="nf-debugger-muted" aria-label="Serialized frontier">
          Frontier (node-id order): next{" "}
          <code>{frontier.next_node_id || "none"}</code> · queued{" "}
          {queued.length ? queued.join(", ") : "none"} · in flight{" "}
          {inFlight.length ? inFlight.join(", ") : "none"}
        </p>
      )}
      <ul className="nf-debugger-overlay-nodes">
        {nodes.map((nodeId) => {
          const kinds: string[] = [];
          if (nodeId === current) kinds.push("current");
          if (queued.includes(nodeId)) kinds.push("queued");
          if (inFlight.includes(nodeId)) kinds.push("in-flight");
          if (breakpoints.includes(nodeId)) kinds.push("breakpoint");
          if (completed.includes(nodeId)) kinds.push("completed");
          const selected = nodeId === selectedNodeId;
          return (
            <li key={nodeId}>
              <button
                type="button"
                className="nf-debugger-overlay-node"
                data-kinds={kinds.join(" ")}
                aria-pressed={selected}
                onClick={() => onSelectNode?.(nodeId)}
              >
                <code>{nodeId}</code>
                <span className="nf-debugger-overlay-tags">
                  {kinds.map((kind) => kind.replace("-", " ")).join(" · ") ||
                    "node"}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
