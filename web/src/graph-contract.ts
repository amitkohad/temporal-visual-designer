/**
 * Frozen `graph.v1` wire contracts (ADR 0073), mirrored from
 * `nexusflow/contracts/graph.py`. Types, closed vocabularies and pure helpers only; the golden
 * `mvp-slice` fixtures (`mvp-slice-fixtures.test.ts`) keep this file and the Python contract in
 * agreement.
 */

export const GRAPH_RUNTIME_VERSION = "graph.v1";
export const PROOF_RUNTIME_VERSION = "proof.v1";

export const HTTP_JSON_ACTIVITY_REF = {
  activity_id: "nexus.http.json",
  version: "1.0.0",
  artifact_digest:
    "sha256:fd1e7307dff1a791a095e58d9014110e4bf52fd40e4829da835f00f04227be82",
} as const;

/** Proof.v1 SQL query pin (ADR 0076). Not a graph.v1 widen (ADR 0073 stays HTTP-only). */
export const SQL_QUERY_ACTIVITY_REF = {
  activity_id: "nexus.sql.query",
  version: "1.0.0",
  artifact_digest:
    "sha256:07837ef0c11695e1fc3e3f50f243257d134ed141fc19fb64fef9c6d038dee34e",
} as const;

/** Proof.v1 JSON map pin (ADR 0077). Pure transform; not a graph.v1 widen. */
export const JSON_MAP_ACTIVITY_REF = {
  activity_id: "nexus.json.map",
  version: "1.0.0",
  artifact_digest:
    "sha256:756d2a602df6a369bdef013533500b66a1950eac5794f75eda7bb3fe5ed0a2c5",
} as const;

/** Proof.v1 SQL execute pin (ADR 0078). Writes/DDL-safe; not a graph.v1 widen. */
export const SQL_EXECUTE_ACTIVITY_REF = {
  activity_id: "nexus.sql.execute",
  version: "1.0.0",
  artifact_digest:
    "sha256:6fdc0fb99c8fe605b87e8adb716775d70143f3a35bd5e7363ec12bb12a26b534",
} as const;

export const GRAPH_NODE_KINDS = [
  "start",
  "activity",
  "decision",
  "parallel",
  "join",
  "approval",
  "end",
] as const;
export type GraphNodeKind = (typeof GRAPH_NODE_KINDS)[number];

export const GRAPH_REJECTED_KINDS = [
  "loop",
  "child_workflow",
  "wait",
  "set_data",
  "fail",
] as const;

export const GRAPH_ISSUE_CODES = [
  "unsupported_kind",
  "unsupported_error_routes",
  "unsupported_activity",
  "unsupported_execution_mode",
  "unmanaged_approval",
  "invalid_http_input",
  "invalid_decision_rule",
  "invalid_decision_operand",
  "missing_default_branch",
  "invalid_parallel",
  "nested_parallel",
  "unmatched_parallel",
  "unstructured_parallel",
  "unmatched_join",
  "invalid_split",
] as const;
export type GraphIssueCode = (typeof GRAPH_ISSUE_CODES)[number];

export const NODE_PROGRESS_STATES = [
  "pending",
  "running",
  "waiting_approval",
  "completed",
  "failed",
  "skipped",
] as const;
export type NodeProgressState = (typeof NODE_PROGRESS_STATES)[number];

export const SKIP_REASONS = [
  "route_not_taken",
  "branch_cancelled",
  "run_failed",
] as const;
export type SkipReason = (typeof SKIP_REASONS)[number];

export const PROGRESS_RUN_STATES = [
  "dispatch_pending",
  "running",
  "waiting_approval",
  "completed",
  "failed",
  "cancelled",
] as const;
export type ProgressRunState = (typeof PROGRESS_RUN_STATES)[number];

export const PROGRESS_PERMISSION = "run.read";

export function progressPath(projectId: string, executionId: string): string {
  return `/projects/${encodeURIComponent(projectId)}/executions/${encodeURIComponent(executionId)}/progress`;
}

export function routeInspectionPath(
  projectId: string,
  sessionId: string,
  nodeId: string,
): string {
  return `/projects/${encodeURIComponent(projectId)}/debug-sessions/${encodeURIComponent(sessionId)}/steps/${encodeURIComponent(nodeId)}/route`;
}

export interface NodeProgress {
  node_id: string;
  state: NodeProgressState;
  branch_path: string[];
  route_port: string | null;
  skip_reason: SkipReason | null;
}

export interface ExecutionProgress {
  execution_id: string;
  release_id: string;
  definition_digest: string;
  runtime_version: typeof GRAPH_RUNTIME_VERSION;
  run_state: ProgressRunState;
  revision: number;
  nodes: NodeProgress[];
}

export const GRAPH_DEBUG_EVENT_KINDS = [
  "step_started",
  "paused",
  "waiting",
  "step_completed",
  "command_accepted",
  "completed",
  "failed",
  "cancelled",
  "decision_routed",
  "fork_started",
  "join_completed",
] as const;
export type GraphDebugEventKind = (typeof GRAPH_DEBUG_EVENT_KINDS)[number];

export interface GraphDebugEvent {
  sequence: number;
  kind: GraphDebugEventKind;
  node_id: string | null;
  state: string;
  revision: number;
  branch_path: string[];
  port: string | null;
}

export interface GraphDebugEvents {
  session_id: string;
  events: GraphDebugEvent[];
  earliest_sequence: number;
  latest_sequence: number;
  next_after: number;
  has_more: boolean;
  gap: boolean;
}

export interface GraphDebugFrontier {
  order: "node_id_ascending";
  next_node_id: string;
  queued: string[];
  in_flight: string[];
}

export interface DecisionRouteInspection {
  session_id: string;
  node_id: string;
  port: string;
  rule_index: number | null;
}

export function serializedFrontier(ready: Iterable<string>): string[] {
  return [...new Set(ready)].sort();
}

export function commandNodeId(
  frontier: Iterable<string>,
  inFlight: Iterable<string>,
): string {
  const ordered = serializedFrontier(frontier);
  const fallback = ordered.length > 0 ? ordered : serializedFrontier(inFlight);
  return fallback[0] ?? "";
}

function exactKeys(value: object, keys: readonly string[]): boolean {
  const actual = Object.keys(value).sort();
  return (
    actual.length === keys.length &&
    [...keys].sort().every((key, index) => key === actual[index])
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isMember(values: readonly string[], value: unknown): boolean {
  return typeof value === "string" && values.includes(value);
}

/** Strict, payload-free progress guard: exact keys, closed vocabularies, sorted unique nodes. */
export function isExecutionProgress(
  value: unknown,
): value is ExecutionProgress {
  if (
    !isRecord(value) ||
    !exactKeys(value, [
      "execution_id",
      "release_id",
      "definition_digest",
      "runtime_version",
      "run_state",
      "revision",
      "nodes",
    ]) ||
    value.runtime_version !== GRAPH_RUNTIME_VERSION ||
    !isMember(PROGRESS_RUN_STATES, value.run_state) ||
    !Number.isSafeInteger(value.revision) ||
    (value.revision as number) < 0 ||
    !Array.isArray(value.nodes)
  )
    return false;
  const ids: string[] = [];
  for (const node of value.nodes) {
    if (
      !isRecord(node) ||
      !exactKeys(node, [
        "node_id",
        "state",
        "branch_path",
        "route_port",
        "skip_reason",
      ]) ||
      typeof node.node_id !== "string" ||
      !isMember(NODE_PROGRESS_STATES, node.state) ||
      !Array.isArray(node.branch_path) ||
      node.branch_path.length > 1 ||
      !(node.route_port === null || typeof node.route_port === "string") ||
      !(
        node.skip_reason === null || isMember(SKIP_REASONS, node.skip_reason)
      ) ||
      (node.skip_reason !== null) !== (node.state === "skipped") ||
      (node.route_port !== null && node.state !== "completed")
    )
      return false;
    ids.push(node.node_id);
  }
  return ids.every((id, index) => index === 0 || ids[index - 1] < id);
}

export function isGraphDebugFrontier(
  value: unknown,
): value is GraphDebugFrontier {
  if (
    !isRecord(value) ||
    !exactKeys(value, ["order", "next_node_id", "queued", "in_flight"]) ||
    value.order !== "node_id_ascending" ||
    typeof value.next_node_id !== "string" ||
    !Array.isArray(value.queued) ||
    !Array.isArray(value.in_flight)
  )
    return false;
  const queued = value.queued as string[];
  const inFlight = value.in_flight as string[];
  const same = (left: string[], right: string[]) =>
    left.length === right.length &&
    left.every((item, index) => item === right[index]);
  return (
    same(queued, serializedFrontier(queued)) &&
    same(inFlight, serializedFrontier(inFlight)) &&
    value.next_node_id === commandNodeId(queued, inFlight)
  );
}
