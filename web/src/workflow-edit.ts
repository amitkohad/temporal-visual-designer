/** MVP executable graph edits for the connected Designer subset. */
import type {
  DecisionRoute,
  ProjectDocument,
  DesignerEdge,
  ProjectNode,
  VisualKind,
} from "./model";
import { isIdentifier, isObject, type JsonObject } from "./project-api";
import {
  HTTP_JSON_ACTIVITY_REF,
  JSON_MAP_ACTIVITY_REF,
  SQL_EXECUTE_ACTIVITY_REF,
  SQL_QUERY_ACTIVITY_REF,
} from "./graph-contract";
import { BLOB_GET_ACTIVITY_REF, BLOB_PUT_ACTIVITY_REF } from "./blob-contract";
import { blobGetMappingFields, blobPutMappingFields } from "./blob-edit";
import { childWorkflowWireNode } from "./child-workflow";
import { sqlExecuteMappingFields } from "./sql-execute-edit";
import {
  BRANCH_PORT,
  branchNumber,
  decisionMappingFields,
  decisionPorts,
  defaultDelayUntilConfig,
  delayUntilConfigProblem,
  delayUntilMappingFields,
  httpMappingFields,
  jsonMapMappingFields,
  sqlMappingFields,
} from "./workflow-edit-wire";
import type { DelayUntilConfig } from "./model";
import { retryPolicyWire, sameRetryPolicyWire } from "./retry-policy";
import { defaultVariableAssign, variableMappingFields } from "./variables-edit";

const NODE_LIMIT = 50;
const clamp = (value: number, minimum: number, maximum: number): number =>
  Math.max(minimum, Math.min(maximum, value));

const visualToWire: Partial<Record<VisualKind, string>> = {
  start: "start",
  end: "end",
  approval: "approval",
  decision: "decision",
  timer: "wait",
  delay_until: "wait",
  http: "activity",
  sql: "activity",
  json_map: "activity",
  sql_execute: "activity",
  blob_get: "activity",
  blob_put: "activity",
  parallel: "parallel",
  join: "join",
  update: "set_data",
  subworkflow: "child_workflow",
};

export type InsertableKind = "approval" | "timer" | "subworkflow";
export type AllocatableKind =
  | InsertableKind
  | "decision"
  | "http"
  | "sql"
  | "json_map"
  | "sql_execute"
  | "delay_until"
  | "parallel"
  | "join"
  | "update";

export function parseDecisionRoute(value: unknown): DecisionRoute | undefined {
  if (
    !isObject(value) ||
    value.schema_version !== "0.1" ||
    value.kind !== "approval_outcome" ||
    !isIdentifier(value.source_node_id)
  )
    return undefined;
  return {
    schema_version: "0.1",
    kind: "approval_outcome",
    source_node_id: value.source_node_id,
  };
}

export function topologyKey(document: ProjectDocument): string {
  return JSON.stringify({
    nodes: document.nodes.map((node) => [
      node.id,
      node.kind,
      node.decisionRoute ?? null,
      node.http ?? null,
      node.sql ?? null,
      node.jsonMap ?? null,
      node.sqlExecute ?? null,
      node.blobGet ?? null,
      node.blobPut ?? null,
      node.decisionConfig ?? null,
      node.onReject ?? null,
      node.wait ?? null,
      node.delayUntil ?? null,
      node.childWorkflow ?? null,
      node.policy ?? null,
      node.variable ?? null,
    ]),
    edges: document.edges,
  });
}

/** proof.v1 wait duration; ADR 0073 rejects wait under graph.v1. */
export function waitSecondsProblem(seconds: number): string | null {
  if (
    typeof seconds !== "number" ||
    !Number.isFinite(seconds) ||
    seconds < 0 ||
    seconds > 86400
  ) {
    return "Wait duration must be a finite number of seconds between 0 and 86400.";
  }
  return null;
}

export function setWaitSeconds(
  document: ProjectDocument,
  nodeId: string,
  seconds: number,
):
  | { ok: true; document: ProjectDocument; selectedId: string }
  | { ok: false; message: string } {
  const node = document.nodes.find((item) => item.id === nodeId);
  if (!node || node.kind !== "timer")
    return { ok: false, message: "Select a Wait step." };
  const problem = waitSecondsProblem(seconds);
  if (problem) return { ok: false, message: problem };
  return {
    ok: true,
    selectedId: nodeId,
    document: {
      nodes: document.nodes.map((item) =>
        item.id === nodeId ? { ...item, wait: { seconds } } : item,
      ),
      edges: document.edges,
    },
  };
}

export function setDelayUntilConfig(
  document: ProjectDocument,
  nodeId: string,
  config: DelayUntilConfig,
):
  | { ok: true; document: ProjectDocument; selectedId: string }
  | { ok: false; message: string } {
  const node = document.nodes.find((item) => item.id === nodeId);
  if (!node || node.kind !== "delay_until")
    return { ok: false, message: "Select a Delay until step." };
  const problem = delayUntilConfigProblem(config);
  if (problem) return { ok: false, message: problem };
  return {
    ok: true,
    selectedId: nodeId,
    document: {
      nodes: document.nodes.map((item) =>
        item.id === nodeId
          ? {
              ...item,
              delayUntil: { until: config.until, timezone: config.timezone },
            }
          : item,
      ),
      edges: document.edges,
    },
  };
}

export function insertDelayUntilStep(
  document: ProjectDocument,
  afterId: string,
):
  | { ok: true; document: ProjectDocument; selectedId: string }
  | { ok: false; message: string } {
  if (!canInsertAfter(document, afterId))
    return {
      ok: false,
      message:
        "Select a step with exactly one outgoing path to insert after it.",
    };
  if (document.nodes.length >= NODE_LIMIT)
    return { ok: false, message: "This workflow already has 50 steps." };
  const source = document.nodes.find((item) => item.id === afterId);
  const outgoing = document.edges.find((edge) => edge.source === afterId);
  if (!source || !outgoing)
    return {
      ok: false,
      message:
        "Select a step with exactly one outgoing path to insert after it.",
    };
  const id = allocateStepId(document, "delay_until");
  const node: ProjectNode = {
    id,
    kind: "delay_until",
    label: "Delay until",
    description: "Wait until a wall-clock datetime",
    x: Math.max(80, Math.min(1090, source.x)),
    y: Math.max(40, Math.min(740, source.y + 96)),
    delayUntil: defaultDelayUntilConfig(),
  };
  return {
    ok: true,
    selectedId: id,
    document: {
      nodes: [...document.nodes, node],
      edges: [
        ...document.edges.map((edge) =>
          edge.id === outgoing.id ? { ...edge, target: id } : edge,
        ),
        {
          id: `${id}-next`,
          source: id,
          target: outgoing.target,
          ...(outgoing.targetPort ? { targetPort: outgoing.targetPort } : {}),
        },
      ],
    },
  };
}

export function sameTopology(
  left: ProjectDocument,
  right: ProjectDocument,
): boolean {
  return topologyKey(left) === topologyKey(right);
}

export function wireKindForVisual(kind: VisualKind): string | null {
  return Object.hasOwn(visualToWire, kind)
    ? (visualToWire[kind] ?? null)
    : null;
}

export function canInsertAfter(
  document: ProjectDocument,
  afterId: string,
): boolean {
  if (document.nodes.length >= NODE_LIMIT) return false;
  const source = document.nodes.find((node) => node.id === afterId);
  if (
    !source ||
    source.kind === "end" ||
    source.kind === "decision" ||
    source.kind === "parallel"
  )
    return false;
  return document.edges.filter((edge) => edge.source === afterId).length === 1;
}

export function canDeleteStep(
  document: ProjectDocument,
  nodeId: string,
): boolean {
  const node = document.nodes.find((item) => item.id === nodeId);
  if (!node || node.kind === "start" || node.kind === "end") return false;
  const incoming = document.edges.filter((edge) => edge.target === nodeId);
  const outgoing = document.edges.filter((edge) => edge.source === nodeId);
  if (incoming.length !== 1 || outgoing.length !== 1) return false;
  const before = document.nodes.find((item) => item.id === incoming[0].source);
  const after = document.nodes.find((item) => item.id === outgoing[0].target);
  return !(before?.kind === "parallel" && after?.kind === "join");
}

export function canReorderStep(
  document: ProjectDocument,
  nodeId: string,
  direction: "earlier" | "later",
): boolean {
  const node = document.nodes.find((item) => item.id === nodeId);
  if (!node || node.kind === "start" || node.kind === "end") return false;
  const incoming = document.edges.filter((edge) => edge.target === nodeId);
  const outgoing = document.edges.filter((edge) => edge.source === nodeId);
  if (incoming.length !== 1 || outgoing.length !== 1) return false;
  if (direction === "earlier") {
    const predecessor = document.nodes.find(
      (item) => item.id === incoming[0].source,
    );
    if (!predecessor || predecessor.kind === "start") return false;
    return (
      document.edges.filter((edge) => edge.source === predecessor.id).length ===
        1 &&
      document.edges.filter((edge) => edge.target === predecessor.id).length ===
        1
    );
  }
  const successor = document.nodes.find(
    (item) => item.id === outgoing[0].target,
  );
  if (!successor || successor.kind === "end") return false;
  return (
    document.edges.filter((edge) => edge.source === successor.id).length ===
      1 &&
    document.edges.filter((edge) => edge.target === successor.id).length === 1
  );
}

export function deleteDesignerStep(
  document: ProjectDocument,
  nodeId: string,
): ProjectDocument | null {
  if (!canDeleteStep(document, nodeId)) return null;
  const incoming = document.edges.find((edge) => edge.target === nodeId)!;
  const outgoing = document.edges.find((edge) => edge.source === nodeId)!;
  const bridged: DesignerEdge = {
    id: incoming.id,
    source: incoming.source,
    target: outgoing.target,
    ...(incoming.label !== undefined
      ? { label: incoming.label }
      : outgoing.label !== undefined
        ? { label: outgoing.label }
        : {}),
    ...(outgoing.targetPort !== undefined
      ? { targetPort: outgoing.targetPort }
      : {}),
  };
  return {
    nodes: document.nodes.filter((node) => node.id !== nodeId),
    edges: [
      ...document.edges.filter(
        (edge) => edge.source !== nodeId && edge.target !== nodeId,
      ),
      bridged,
    ],
  };
}

export function reorderDesignerStep(
  document: ProjectDocument,
  nodeId: string,
  direction: "earlier" | "later",
): ProjectDocument | null {
  if (!canReorderStep(document, nodeId, direction)) return null;
  const node = document.nodes.find((item) => item.id === nodeId)!;
  if (direction === "earlier") {
    const incoming = document.edges.find((edge) => edge.target === nodeId)!;
    const predecessorId = incoming.source;
    return swapAdjacent(document, predecessorId, node.id);
  }
  const outgoing = document.edges.find((edge) => edge.source === nodeId)!;
  return swapAdjacent(document, node.id, outgoing.target);
}

function swapAdjacent(
  document: ProjectDocument,
  leftId: string,
  rightId: string,
): ProjectDocument | null {
  const intoLeft = document.edges.find((edge) => edge.target === leftId);
  const leftToRight = document.edges.find(
    (edge) => edge.source === leftId && edge.target === rightId,
  );
  const outOfRight = document.edges.find((edge) => edge.source === rightId);
  if (!intoLeft || !leftToRight || !outOfRight) return null;
  const replaced = document.edges
    .filter(
      (edge) =>
        edge.id !== intoLeft.id &&
        edge.id !== leftToRight.id &&
        edge.id !== outOfRight.id,
    )
    .concat([
      {
        id: intoLeft.id,
        source: intoLeft.source,
        target: rightId,
        ...(intoLeft.label !== undefined ? { label: intoLeft.label } : {}),
      },
      {
        id: leftToRight.id,
        source: rightId,
        target: leftId,
        ...(leftToRight.label !== undefined
          ? { label: leftToRight.label }
          : {}),
      },
      {
        id: outOfRight.id,
        source: leftId,
        target: outOfRight.target,
        ...(outOfRight.label !== undefined ? { label: outOfRight.label } : {}),
        ...(outOfRight.targetPort !== undefined
          ? { targetPort: outOfRight.targetPort }
          : {}),
      },
    ]);
  return { nodes: document.nodes, edges: replaced };
}

export function allocateStepId(
  document: ProjectDocument,
  kind: AllocatableKind,
): string {
  let sequence = 1;
  while (
    document.nodes.some((node) => node.id === `${kind}-${sequence}`) ||
    document.edges.some(
      (edge) =>
        edge.id === `${kind}-${sequence}-next` ||
        edge.id.startsWith(`${kind}-${sequence}-`),
    )
  )
    sequence += 1;
  return `${kind}-${sequence}`;
}

/** Insert a decision that splits the single outgoing path into approved/rejected branches. */
export function insertDecisionStep(
  document: ProjectDocument,
  afterId: string,
): ProjectDocument | null {
  if (!canInsertAfter(document, afterId)) return null;
  const source = document.nodes.find((node) => node.id === afterId);
  if (!source) return null;
  const outgoing = document.edges.find((edge) => edge.source === afterId);
  if (!outgoing) return null;
  const end =
    document.nodes.find((node) => node.kind === "end") ??
    document.nodes[document.nodes.length - 1];
  if (!end) return null;
  const id = allocateStepId(document, "decision");
  const priorApproval =
    source.kind === "approval"
      ? source
      : document.nodes.find((node) => node.kind === "approval");
  const node: ProjectNode = {
    id,
    kind: "decision",
    label: "Route result",
    description: "Routes on an approval outcome (authoring subset)",
    x: clamp(source.x + 120, 80, 1090),
    y: clamp(source.y + 96, 40, 740),
    ...(priorApproval
      ? {
          decisionRoute: {
            schema_version: "0.1" as const,
            kind: "approval_outcome" as const,
            source_node_id: priorApproval.id,
          },
        }
      : {}),
  };
  const approved: DesignerEdge = {
    id: `${id}-approved`,
    source: id,
    target: outgoing.target,
    label: "approved",
  };
  const rejected: DesignerEdge = {
    id: `${id}-rejected`,
    source: id,
    target: end.id,
    label: "rejected",
  };
  return {
    nodes: [...document.nodes, node],
    edges: [
      ...document.edges.map((edge) =>
        edge.id === outgoing.id ? { ...edge, target: id } : edge,
      ),
      approved,
      rejected,
    ],
  };
}

export function renameDecisionBranch(
  document: ProjectDocument,
  edgeId: string,
  port: string,
): ProjectDocument | null {
  const trimmed = port.trim();
  if (!isIdentifier(trimmed)) return null;
  const edge = document.edges.find((item) => item.id === edgeId);
  if (!edge) return null;
  const source = document.nodes.find((node) => node.id === edge.source);
  if (!source || source.kind !== "decision") return null;
  const siblings = document.edges.filter((item) => item.source === edge.source);
  if (
    siblings.some(
      (item) => item.id !== edgeId && (item.label ?? "") === trimmed,
    )
  )
    return null;
  return {
    nodes: document.nodes,
    edges: document.edges.map((item) =>
      item.id === edgeId ? { ...item, label: trimmed } : item,
    ),
  };
}

export function setDecisionRoute(
  document: ProjectDocument,
  nodeId: string,
  route: DecisionRoute | undefined,
): ProjectDocument | null {
  const node = document.nodes.find((item) => item.id === nodeId);
  if (!node || node.kind !== "decision") return null;
  if (route !== undefined) {
    if (
      route.schema_version !== "0.1" ||
      route.kind !== "approval_outcome" ||
      !isIdentifier(route.source_node_id) ||
      !document.nodes.some(
        (item) => item.id === route.source_node_id && item.kind === "approval",
      )
    )
      return null;
  }
  return {
    ...document,
    nodes: document.nodes.map((item) => {
      if (item.id !== nodeId) return item;
      if (route === undefined) {
        return {
          id: item.id,
          kind: item.kind,
          label: item.label,
          description: item.description,
          x: item.x,
          y: item.y,
        };
      }
      return { ...item, decisionRoute: route };
    }),
  };
}

/** Default wire payload for an inserted MVP step. Preserves template assignment shape when available. */
export function defaultWireNode(
  kind: "approval" | "wait" | "decision" | "set_data",
  nodeId: string,
  workflow?: JsonObject,
  route?: DecisionRoute,
): JsonObject {
  if (!isIdentifier(nodeId)) throw new Error("invalid node id");
  if (kind === "wait") {
    return {
      node_id: nodeId,
      kind: "wait",
      named_ports: { inputs: ["in"], outputs: ["out"] },
      input_mapping: { seconds: 60 },
    };
  }
  if (kind === "set_data") {
    return {
      node_id: nodeId,
      kind: "set_data",
      named_ports: { inputs: ["in"], outputs: ["out"] },
      input_mapping: variableMappingFields(defaultVariableAssign()),
    };
  }
  if (kind === "decision") {
    return {
      node_id: nodeId,
      kind: "decision",
      named_ports: { inputs: ["in"], outputs: ["approved", "rejected"] },
      input_mapping: route
        ? {
            route: {
              schema_version: "0.1",
              kind: "approval_outcome",
              source_node_id: route.source_node_id,
            },
          }
        : {},
    };
  }
  let humanTask: JsonObject = {
    rule: "any_one",
    user_ids: ["pending-assignment"],
    group_ids: [],
  };
  if (workflow && Array.isArray(workflow.nodes)) {
    for (const value of workflow.nodes) {
      if (
        isObject(value) &&
        value.kind === "approval" &&
        isObject(value.input_mapping) &&
        isObject(value.input_mapping.human_task)
      ) {
        humanTask = {
          ...value.input_mapping.human_task,
        };
        break;
      }
    }
  }
  return {
    node_id: nodeId,
    kind: "approval",
    // Match API-normalized optional fields so save acknowledgement stays identical
    // for newly inserted approvals (including parallel-branch scaffolds).
    activity_ref: null,
    maximum_iterations: null,
    policy: null,
    named_ports: { inputs: ["in"], outputs: ["out"] },
    input_mapping: { human_task: humanTask },
  };
}

function priorMapping(existing: JsonObject | undefined): JsonObject {
  return existing && isObject(existing.input_mapping)
    ? { ...existing.input_mapping }
    : {};
}

/** Wire node for graph.v1 kinds; null when the node follows the legacy path. */
function graphWireNode(
  node: ProjectNode,
  existing: JsonObject | undefined,
  document: ProjectDocument,
): JsonObject | null {
  // The API normalizes these optional node fields to explicit nulls and the save acknowledgement
  // must match the saved content, so new graph nodes carry them from the start; stored nodes keep
  // exactly the shape they were read with.
  const base: JsonObject = existing
    ? { ...existing }
    : { activity_ref: null, maximum_iterations: null, policy: null };
  if (node.kind === "http") {
    if (!node.http) throw new Error();
    const authored = node.policy ? retryPolicyWire(node.policy) : null;
    // Prefer the stored wire object when compact authored policy matches, so
    // projection defaults do not expand `{timeout_seconds, maximum_attempts}`.
    const policy =
      authored &&
      isObject(base.policy) &&
      sameRetryPolicyWire(authored, base.policy)
        ? base.policy
        : (authored ??
          (isObject(base.policy)
            ? base.policy
            : { timeout_seconds: 30, maximum_attempts: 1 }));
    return {
      ...base,
      node_id: node.id,
      kind: "activity",
      activity_ref: { ...HTTP_JSON_ACTIVITY_REF },
      policy,
      named_ports: { inputs: ["in"], outputs: ["out"] },
      input_mapping: {
        ...priorMapping(existing),
        ...httpMappingFields(node.http),
      },
    };
  }
  if (node.kind === "sql") {
    if (!node.sql) throw new Error();
    return {
      ...base,
      node_id: node.id,
      kind: "activity",
      activity_ref: { ...SQL_QUERY_ACTIVITY_REF },
      policy: isObject(base.policy)
        ? base.policy
        : { timeout_seconds: 30, maximum_attempts: 1 },
      named_ports: { inputs: ["in"], outputs: ["out"] },
      input_mapping: {
        ...priorMapping(existing),
        ...sqlMappingFields(node.sql),
      },
    };
  }
  if (node.kind === "json_map") {
    if (!node.jsonMap) throw new Error();
    return {
      ...base,
      node_id: node.id,
      kind: "activity",
      activity_ref: { ...JSON_MAP_ACTIVITY_REF },
      policy: isObject(base.policy)
        ? base.policy
        : { timeout_seconds: 30, maximum_attempts: 1 },
      named_ports: { inputs: ["in"], outputs: ["out"] },
      input_mapping: {
        ...priorMapping(existing),
        ...jsonMapMappingFields(node.jsonMap),
      },
    };
  }
  if (node.kind === "sql_execute") {
    if (!node.sqlExecute) throw new Error();
    return {
      ...base,
      node_id: node.id,
      kind: "activity",
      activity_ref: { ...SQL_EXECUTE_ACTIVITY_REF },
      policy: isObject(base.policy)
        ? base.policy
        : { timeout_seconds: 30, maximum_attempts: 1 },
      named_ports: { inputs: ["in"], outputs: ["out"] },
      input_mapping: {
        ...priorMapping(existing),
        ...sqlExecuteMappingFields(node.sqlExecute),
      },
    };
  }
  if (node.kind === "blob_get") {
    if (!node.blobGet) throw new Error();
    const authored = node.policy ? retryPolicyWire(node.policy) : null;
    const policy =
      authored &&
      isObject(base.policy) &&
      sameRetryPolicyWire(authored, base.policy)
        ? base.policy
        : (authored ??
          (isObject(base.policy)
            ? base.policy
            : { timeout_seconds: 30, maximum_attempts: 1 }));
    return {
      ...base,
      node_id: node.id,
      kind: "activity",
      activity_ref: { ...BLOB_GET_ACTIVITY_REF },
      policy,
      named_ports: { inputs: ["in"], outputs: ["out"] },
      input_mapping: {
        ...priorMapping(existing),
        ...blobGetMappingFields(node.blobGet),
      },
    };
  }
  if (node.kind === "blob_put") {
    if (!node.blobPut) throw new Error();
    const authored = node.policy ? retryPolicyWire(node.policy) : null;
    const policy =
      authored &&
      isObject(base.policy) &&
      sameRetryPolicyWire(authored, base.policy)
        ? base.policy
        : (authored ??
          (isObject(base.policy)
            ? base.policy
            : { timeout_seconds: 30, maximum_attempts: 1 }));
    return {
      ...base,
      node_id: node.id,
      kind: "activity",
      activity_ref: { ...BLOB_PUT_ACTIVITY_REF },
      policy,
      named_ports: { inputs: ["in"], outputs: ["out"] },
      input_mapping: {
        ...priorMapping(existing),
        ...blobPutMappingFields(node.blobPut),
      },
    };
  }
  if (node.kind === "decision" && node.decisionConfig) {
    const mapping = priorMapping(existing);
    delete mapping.route;
    return {
      ...base,
      node_id: node.id,
      kind: "decision",
      named_ports: {
        inputs: ["in"],
        outputs: decisionPorts(node.decisionConfig),
      },
      input_mapping: {
        ...mapping,
        ...decisionMappingFields(node.decisionConfig),
      },
    };
  }
  if (node.kind === "parallel") {
    const outputs = document.edges
      .filter((edge) => edge.source === node.id)
      .map((edge) => edge.label)
      .filter(
        (label): label is string =>
          typeof label === "string" && BRANCH_PORT.test(label),
      )
      .sort((left, right) => branchNumber(left) - branchNumber(right));
    if (
      outputs.length < 2 ||
      new Set(outputs).size !== outputs.length ||
      outputs.length !==
        document.edges.filter((e) => e.source === node.id).length
    )
      throw new Error();
    return {
      ...base,
      node_id: node.id,
      kind: "parallel",
      named_ports: { inputs: ["in"], outputs },
      input_mapping: priorMapping(existing),
    };
  }
  if (node.kind === "join") {
    const inputs = document.edges
      .filter((edge) => edge.target === node.id)
      .map((edge) => edge.targetPort)
      .filter(
        (port): port is string =>
          typeof port === "string" && BRANCH_PORT.test(port),
      )
      .sort((left, right) => branchNumber(left) - branchNumber(right));
    if (
      inputs.length < 1 ||
      new Set(inputs).size !== inputs.length ||
      inputs.length !==
        document.edges.filter((e) => e.target === node.id).length
    )
      throw new Error();
    return {
      ...base,
      node_id: node.id,
      kind: "join",
      named_ports: { inputs, outputs: ["out"] },
      input_mapping: priorMapping(existing),
    };
  }
  return null;
}

export function rebuildWorkflowFromDocument(
  workflow: JsonObject,
  document: ProjectDocument,
): JsonObject {
  if (
    !isObject(workflow) ||
    !Array.isArray(workflow.nodes) ||
    !Array.isArray(workflow.edges) ||
    document.nodes.length < 2 ||
    document.nodes.length > NODE_LIMIT ||
    document.edges.length > 200
  )
    throw new Error();
  const prior = new Map<string, JsonObject>();
  for (const value of workflow.nodes) {
    if (!isObject(value) || !isIdentifier(value.node_id)) throw new Error();
    prior.set(value.node_id, value);
  }
  const ids = new Set<string>();
  const branchPorts = new Map<string, string[]>();
  for (const node of document.nodes) {
    if (node.kind !== "decision" || node.decisionConfig) continue;
    const ports = document.edges
      .filter((edge) => edge.source === node.id)
      .map((edge) => edge.label)
      .filter((label): label is string => typeof label === "string");
    if (
      ports.length < 2 ||
      ports.some((port) => !isIdentifier(port)) ||
      new Set(ports).size !== ports.length
    )
      throw new Error();
    branchPorts.set(node.id, ports);
  }
  const nodes: JsonObject[] = document.nodes.map((node) => {
    if (ids.has(node.id) || !isIdentifier(node.id)) throw new Error();
    ids.add(node.id);
    const wireKind = wireKindForVisual(node.kind);
    if (!wireKind) throw new Error();
    const existing = prior.get(node.id);
    if (existing && existing.kind !== wireKind) throw new Error();
    const graph = graphWireNode(node, existing, document);
    if (graph) return graph;
    if (existing) {
      if (wireKind === "decision") {
        const outputs = branchPorts.get(node.id);
        if (!outputs) throw new Error();
        const mapping = priorMapping(existing);
        if (node.decisionRoute) {
          mapping.route = {
            schema_version: "0.1",
            kind: "approval_outcome",
            source_node_id: node.decisionRoute.source_node_id,
          };
        } else if (Object.hasOwn(mapping, "route")) {
          delete mapping.route;
        }
        const named =
          isObject(existing.named_ports) &&
          Array.isArray(existing.named_ports.inputs)
            ? existing.named_ports
            : { inputs: ["in"], outputs: outputs };
        return {
          ...existing,
          node_id: node.id,
          kind: wireKind,
          named_ports: {
            ...named,
            inputs: named.inputs,
            outputs,
          },
          input_mapping: mapping,
        };
      }
      if (wireKind === "approval") {
        const mapping = priorMapping(existing);
        if (node.onReject) mapping.on_reject = node.onReject;
        if (node.assigneeUserIds) {
          const humanTask: JsonObject = isObject(mapping.human_task)
            ? { ...mapping.human_task }
            : { rule: "any_one", user_ids: [], group_ids: [] };
          humanTask.user_ids = [...node.assigneeUserIds];
          mapping.human_task = humanTask;
        }
        if (node.onReject || node.assigneeUserIds) {
          return {
            ...existing,
            node_id: node.id,
            kind: wireKind,
            input_mapping: mapping,
          };
        }
      }
      if (wireKind === "wait") {
        if (node.kind === "delay_until") {
          const config = node.delayUntil ?? defaultDelayUntilConfig();
          return {
            ...existing,
            node_id: node.id,
            kind: wireKind,
            input_mapping: delayUntilMappingFields(config),
          };
        }
        const seconds = node.wait?.seconds ?? 60;
        return {
          ...existing,
          node_id: node.id,
          kind: wireKind,
          input_mapping: {
            seconds,
          },
        };
      }
      if (wireKind === "child_workflow") {
        return childWorkflowWireNode(node, existing);
      }
      if (wireKind === "set_data") {
        const variable = node.variable ?? defaultVariableAssign();
        return {
          ...existing,
          node_id: node.id,
          kind: wireKind,
          input_mapping: variableMappingFields(variable),
        };
      }
      return { ...existing, node_id: node.id, kind: wireKind };
    }
    if (
      wireKind !== "approval" &&
      wireKind !== "wait" &&
      wireKind !== "decision" &&
      wireKind !== "child_workflow" &&
      wireKind !== "set_data"
    )
      throw new Error();
    if (wireKind === "decision") {
      const outputs = branchPorts.get(node.id) ?? ["approved", "rejected"];
      const created = defaultWireNode(
        "decision",
        node.id,
        workflow,
        node.decisionRoute,
      );
      return {
        ...created,
        named_ports: { inputs: ["in"], outputs },
      };
    }
    if (wireKind === "child_workflow") {
      return childWorkflowWireNode(node, undefined);
    }
    const created = defaultWireNode(wireKind, node.id, workflow);
    if (wireKind === "wait") {
      if (node.kind === "delay_until") {
        const config = node.delayUntil ?? defaultDelayUntilConfig();
        return {
          ...created,
          input_mapping: delayUntilMappingFields(config),
        };
      }
      const seconds = node.wait?.seconds ?? 60;
      return {
        ...created,
        input_mapping: { seconds },
      };
    }
    if (wireKind === "set_data") {
      const variable = node.variable ?? defaultVariableAssign();
      return {
        ...created,
        input_mapping: variableMappingFields(variable),
      };
    }
    if (wireKind === "approval") {
      const mapping: JsonObject = {
        ...((created.input_mapping as JsonObject) ?? {}),
      };
      if (node.onReject) mapping.on_reject = node.onReject;
      if (node.assigneeUserIds) {
        const humanTask: JsonObject = isObject(mapping.human_task)
          ? { ...mapping.human_task }
          : { rule: "any_one", user_ids: [], group_ids: [] };
        humanTask.user_ids = [...node.assigneeUserIds];
        mapping.human_task = humanTask;
      }
      if (node.onReject || node.assigneeUserIds)
        return { ...created, input_mapping: mapping };
    }
    return created;
  });
  const ports = new Map(
    nodes.map((node) => {
      if (
        !isObject(node.named_ports) ||
        !Array.isArray(node.named_ports.inputs) ||
        !Array.isArray(node.named_ports.outputs)
      )
        throw new Error();
      return [
        node.node_id as string,
        {
          inputs: node.named_ports.inputs as string[],
          outputs: node.named_ports.outputs as string[],
        },
      ];
    }),
  );
  const edges: JsonObject[] = document.edges.map((edge) => {
    if (
      !isIdentifier(edge.source) ||
      !isIdentifier(edge.target) ||
      !ids.has(edge.source) ||
      !ids.has(edge.target)
    )
      throw new Error();
    const sourceNode = document.nodes.find((node) => node.id === edge.source)!;
    const sourcePorts = ports.get(edge.source)!;
    const targetPorts = ports.get(edge.target)!;
    const sourcePort =
      sourceNode.kind === "decision" || sourceNode.kind === "parallel"
        ? (edge.label ?? sourcePorts.outputs[0])
        : sourcePorts.outputs[0];
    const targetPort = edge.targetPort ?? targetPorts.inputs[0];
    if (
      !isIdentifier(sourcePort) ||
      !isIdentifier(targetPort) ||
      !sourcePorts.outputs.includes(sourcePort) ||
      !targetPorts.inputs.includes(targetPort)
    )
      throw new Error();
    return {
      source_node_id: edge.source,
      source_port: sourcePort,
      target_node_id: edge.target,
      target_port: targetPort,
    };
  });
  return {
    ...workflow,
    nodes,
    edges,
    error_routes: Array.isArray(workflow.error_routes)
      ? workflow.error_routes
      : [],
  };
}

export function layoutDefaultsForInsert(
  source: ProjectNode,
  kind: InsertableKind,
  id: string,
): ProjectNode {
  const labels =
    kind === "approval"
      ? {
          label: "New approval",
          description: "Approvers not configured",
        }
      : kind === "timer"
        ? {
            label: "Wait timer",
            description: "Durable delay · 60 seconds (proof.v1)",
          }
        : {
            label: "Invoke child workflow",
            description: "Same-project Temporal child · await (proof.v1)",
          };
  return {
    id,
    kind,
    label: labels.label,
    description: labels.description,
    x: clamp(source.x + 120, 80, 1090),
    y: clamp(source.y + 96, 40, 740),
    ...(kind === "timer" ? { wait: { seconds: 60 } } : {}),
    ...(kind === "subworkflow"
      ? {
          childWorkflow: {
            workflowId: "",
            completion: "await" as const,
            input: {},
          },
        }
      : {}),
  };
}
