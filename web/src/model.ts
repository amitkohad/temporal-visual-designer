/** Local authoring sample state. This is not a deployable workflow contract. */
export type NodeKind =
  | "start"
  | "approval"
  | "decision"
  | "reference"
  | "update"
  | "subworkflow"
  | "end"
  | "timer";

/** Kinds that exist only in connected projects (wire activity, parallel and join). */
export type VisualKind = NodeKind | "http" | "parallel" | "join";

/** Minimal decision route subset — approval outcome only; not a general expression language. */
export type DecisionRoute = {
  schema_version: "0.1";
  kind: "approval_outcome";
  source_node_id: string;
};

export type HttpMethod =
  | "GET"
  | "HEAD"
  | "POST"
  | "PUT"
  | "PATCH"
  | "DELETE"
  | "OPTIONS";

/** Literal request fields for a graph.v1 HTTP JSON activity in mock mode. */
export interface HttpNodeConfig {
  connectionId: string;
  connectionRevision: string;
  fixtureDigest: string;
  method: HttpMethod;
  path: string;
  jsonBody: Record<string, unknown> | null;
}

export type ConditionLiteral = string | number | boolean;
export type ConditionOperator =
  | "eq"
  | "ne"
  | "gt"
  | "gte"
  | "lt"
  | "lte"
  | "in";

export type ConditionOperand =
  | { kind: "input"; pointer: string }
  | { kind: "status_code"; nodeId: string }
  | { kind: "approval_outcome"; nodeId: string };

export interface DecisionRule {
  port: string;
  left: ConditionOperand;
  op: ConditionOperator;
  right: ConditionLiteral | ConditionLiteral[];
}

/** graph.v1 decision: ordered rules plus a mandatory default port. */
export interface DecisionConfig {
  rules: DecisionRule[];
  defaultPort: string;
}

export type ApprovalOnReject = "fail" | "continue";

/** proof.v1 wait/timer delay (Temporal sleep). ADR 0073 rejects wait in graph.v1. */
export interface WaitConfig {
  /** Finite seconds in [0, 86400]; matches proof preflight. */
  seconds: number;
}

/** proof.v1 child_workflow binding. ADR 0073 rejects child_workflow in graph.v1. */
export interface ChildWorkflowConfig {
  workflowId: string;
  completion: "await" | "abandon";
  input: import("./project-api").JsonObject;
}

/**
 * Schema-typed workflow variable assign (wire kind `set_data` / visual `update`).
 * ADR 0073 rejects `set_data` in graph.v1; proof.v1 also does not execute it yet.
 */
export type VariableValueType = "string" | "number" | "integer" | "boolean";
export type VariableValueSource =
  | { kind: "literal"; value: string | number | boolean }
  | { kind: "input"; path: string }
  | { kind: "step"; nodeId: string; path: string };
export interface VariableAssignConfig {
  name: string;
  valueType: VariableValueType;
  source: VariableValueSource;
}

/** Activity Node.policy / Temporal RetryPolicy fields (camelCase visual form). */
export interface ActivityRetryPolicy {
  timeoutSeconds: number;
  maximumAttempts: number;
  initialIntervalSeconds: number;
  backoffCoefficient: number;
  /** Null means Temporal SDK default (100 × initial interval). */
  maximumIntervalSeconds: number | null;
  nonRetryableErrorTypes: string[];
}

export interface DesignerNode<K extends string = NodeKind> {
  id: string;
  kind: K;
  label: string;
  description: string;
  x: number;
  y: number;
  /** Present on decision nodes when an approval-outcome route is authored. */
  decisionRoute?: DecisionRoute;
  /** Present on http nodes (wire kind activity). */
  http?: HttpNodeConfig;
  /** Present on graph.v1 decision nodes; distinct from the legacy decisionRoute. */
  decisionConfig?: DecisionConfig;
  /** Present on approval nodes whose wire input_mapping declares on_reject. */
  onReject?: ApprovalOnReject;
  /** Present on timer nodes (wire kind wait); proof.v1 only. */
  wait?: WaitConfig;
  /** Present on subworkflow nodes (wire kind child_workflow); proof.v1 only. */
  childWorkflow?: ChildWorkflowConfig;
  /** Present on http activity nodes; maps to wire Node.policy. */
  policy?: ActivityRetryPolicy;
  /** Present on update nodes (wire kind set_data); Variables assign. */
  variable?: VariableAssignConfig;
}

export interface DesignerEdge {
  id: string;
  source: string;
  target: string;
  label?: string;
  /** Target port; only recorded for join targets (branch_<n>). */
  targetPort?: string;
}

export interface DesignerDocument<K extends string = NodeKind> {
  nodes: DesignerNode<K>[];
  edges: DesignerEdge[];
}

export interface EditorState<K extends string = NodeKind> {
  document: DesignerDocument<K>;
  past: DesignerDocument<K>[];
  future: DesignerDocument<K>[];
  selectedId: string;
}

export type ProjectNode = DesignerNode<VisualKind>;
export type ProjectDocument = DesignerDocument<VisualKind>;
export type ProjectEditorState = EditorState<VisualKind>;

export type EditorAction =
  | { type: "select"; id: string }
  | { type: "rename"; id: string; label: string }
  | { type: "describe"; id: string; description: string }
  | { type: "edit"; id: string; label: string; description: string }
  | { type: "move"; id: string; dx: number; dy: number }
  | {
      type: "insert";
      kind: "approval" | "timer" | "subworkflow";
      afterId: string;
    }
  | {
      type: "replace";
      document: DesignerDocument<string>;
      selectedId?: string;
    }
  | { type: "undo" }
  | { type: "redo" };

const HISTORY_LIMIT = 50;
const NODE_LIMIT = 50;
const clamp = (value: number, minimum: number, maximum: number): number =>
  Math.max(minimum, Math.min(maximum, value));

/** Every call owns independent arrays and node/edge objects. */
export function initialState(): EditorState {
  return {
    document: {
      nodes: [
        {
          id: "start",
          kind: "start",
          label: "Start",
          description: "",
          x: 570,
          y: 94,
        },
        {
          id: "approval",
          kind: "approval",
          label: "Manager approval",
          description: "Purchasing managers · Any one",
          x: 570,
          y: 208,
        },
        {
          id: "decision",
          kind: "decision",
          label: "Approval outcome",
          description: "",
          x: 570,
          y: 363,
        },
        {
          id: "reference",
          kind: "reference",
          label: "Create reference",
          description: "Generate purchase reference",
          x: 288,
          y: 363,
        },
        {
          id: "status",
          kind: "update",
          label: "Set request status",
          description: "Status = Rejected",
          x: 852,
          y: 363,
        },
        {
          id: "subworkflow",
          kind: "subworkflow",
          label: "Create purchase order",
          description: "Reusable workflow · v1.2",
          x: 288,
          y: 538,
        },
        {
          id: "end",
          kind: "end",
          label: "End",
          description: "",
          x: 570,
          y: 726,
        },
      ],
      edges: [
        { id: "start-approval", source: "start", target: "approval" },
        { id: "approval-decision", source: "approval", target: "decision" },
        {
          id: "decision-approved",
          source: "decision",
          target: "reference",
          label: "Approved",
        },
        {
          id: "decision-rejected",
          source: "decision",
          target: "status",
          label: "Rejected",
        },
        {
          id: "reference-subworkflow",
          source: "reference",
          target: "subworkflow",
        },
        { id: "subworkflow-end", source: "subworkflow", target: "end" },
        { id: "status-end", source: "status", target: "end" },
      ],
    },
    past: [],
    future: [],
    selectedId: "decision",
  };
}

function selection<K extends string>(
  document: DesignerDocument<K>,
  selectedId: string,
): string {
  return document.nodes.some((node) => node.id === selectedId)
    ? selectedId
    : (document.nodes.find((node) => node.id === "decision")?.id ??
        document.nodes[0]?.id ??
        "");
}

function commit<K extends string>(
  state: EditorState<K>,
  document: DesignerDocument<K>,
  selectedId = state.selectedId,
): EditorState<K> {
  return {
    document,
    past: [...state.past, state.document].slice(-HISTORY_LIMIT),
    future: [],
    selectedId: selection(document, selectedId),
  };
}

/** All edits are immutable and invalid/empty operations preserve state identity. */
export function editorReducer<K extends string = NodeKind>(
  state: EditorState<K>,
  action: EditorAction,
): EditorState<K> {
  if (typeof action !== "object" || action === null || Array.isArray(action))
    return state;
  if (action.type === "undo") {
    const document = state.past.at(-1);
    if (!document) return state;
    return {
      document,
      past: state.past.slice(0, -1),
      future: [state.document, ...state.future].slice(0, HISTORY_LIMIT),
      selectedId: selection(document, state.selectedId),
    };
  }
  if (action.type === "redo") {
    const document = state.future[0];
    if (!document) return state;
    return {
      document,
      past: [...state.past, state.document].slice(-HISTORY_LIMIT),
      future: state.future.slice(1),
      selectedId: selection(document, state.selectedId),
    };
  }
  if (action.type === "replace") {
    if (
      !action.document ||
      !Array.isArray(action.document.nodes) ||
      !Array.isArray(action.document.edges) ||
      action.document.nodes.length < 1 ||
      action.document.nodes.length > NODE_LIMIT ||
      action.document.edges.length > 200
    )
      return state;
    return commit(
      state,
      action.document as DesignerDocument<K>,
      action.selectedId ?? state.selectedId,
    );
  }
  if (action.type === "insert") {
    if (
      (action.kind !== "approval" &&
        action.kind !== "timer" &&
        action.kind !== "subworkflow") ||
      typeof action.afterId !== "string" ||
      state.document.nodes.length >= NODE_LIMIT
    )
      return state;
    const source = state.document.nodes.find(
      (node) => node.id === action.afterId,
    );
    const outgoing = state.document.edges.filter(
      (edge) => edge.source === action.afterId,
    );
    if (!source || source.kind === "end" || outgoing.length !== 1) return state;
    const edge = outgoing[0];
    if (!edge) return state;
    let sequence = 1;
    while (
      state.document.nodes.some(
        (node) => node.id === `${action.kind}-${sequence}`,
      ) ||
      state.document.edges.some(
        (item) => item.id === `${action.kind}-${sequence}-next`,
      )
    )
      sequence += 1;
    const id = `${action.kind}-${sequence}`;
    const labels =
      action.kind === "approval"
        ? {
            label: "New approval",
            description: "Approvers not configured",
          }
        : action.kind === "timer"
          ? {
              label: "Wait timer",
              description: "Durable delay · 60 seconds (proof.v1)",
            }
          : {
              label: "Invoke child workflow",
              description: "Same-project Temporal child · await (proof.v1)",
            };
    const node: DesignerNode<K> = {
      id,
      kind: action.kind as K,
      label: labels.label,
      description: labels.description,
      x: clamp(source.x + 120, 80, 1090),
      y: clamp(source.y + 96, 40, 740),
      ...(action.kind === "timer" ? { wait: { seconds: 60 } } : {}),
      ...(action.kind === "subworkflow"
        ? {
            childWorkflow: {
              workflowId: "",
              completion: "await" as const,
              input: {},
            },
          }
        : {}),
    };
    const { targetPort, ...retargeted } = edge;
    return commit(
      state,
      {
        nodes: [...state.document.nodes, node],
        edges: [
          ...state.document.edges.map((item) =>
            item.id === edge.id ? { ...retargeted, target: id } : item,
          ),
          {
            id: `${id}-next`,
            source: id,
            target: edge.target,
            ...(targetPort ? { targetPort } : {}),
          },
        ],
      },
      id,
    );
  }
  if (!("id" in action) || typeof action.id !== "string") return state;
  const node = state.document.nodes.find((item) => item.id === action.id);
  if (!node) return state;
  if (action.type === "select") {
    return node.id === state.selectedId
      ? state
      : { ...state, selectedId: node.id };
  }
  let updated: DesignerNode<K>;
  switch (action.type) {
    case "edit": {
      if (
        typeof action.label !== "string" ||
        typeof action.description !== "string"
      )
        return state;
      const label = action.label.trim();
      if (!label || label.length > 80 || action.description.length > 240)
        return state;
      if (label === node.label && action.description === node.description)
        return state;
      updated = { ...node, label, description: action.description };
      break;
    }
    case "rename": {
      if (typeof action.label !== "string") return state;
      const label = action.label.trim();
      if (!label || label.length > 80 || label === node.label) return state;
      updated = { ...node, label };
      break;
    }
    case "describe":
      if (
        typeof action.description !== "string" ||
        action.description.length > 240 ||
        action.description === node.description
      )
        return state;
      updated = { ...node, description: action.description };
      break;
    case "move": {
      if (
        typeof action.dx !== "number" ||
        typeof action.dy !== "number" ||
        !Number.isFinite(action.dx) ||
        !Number.isFinite(action.dy)
      )
        return state;
      const x = clamp(node.x + action.dx, 80, 1090);
      const y = clamp(node.y + action.dy, 40, 740);
      if (x === node.x && y === node.y) return state;
      updated = { ...node, x, y };
      break;
    }
    default:
      return state;
  }
  return commit(state, {
    nodes: state.document.nodes.map((item) =>
      item.id === node.id ? updated : item,
    ),
    edges: state.document.edges,
  });
}
