/** Project content projection: layout-only and MVP executable writeback. */
import {
  HTTP_JSON_ACTIVITY_REF,
  JSON_MAP_ACTIVITY_REF,
  SQL_EXECUTE_ACTIVITY_REF,
  SQL_QUERY_ACTIVITY_REF,
} from "./graph-contract";
import { BLOB_GET_ACTIVITY_REF, BLOB_PUT_ACTIVITY_REF } from "./blob-contract";
import {
  isBlobGetActivityRef,
  isBlobPutActivityRef,
  parseBlobGetConfig,
  parseBlobPutConfig,
} from "./blob-edit";
import type { ProjectDocument, ProjectNode, VisualKind } from "./model";
import { isIdentifier, isObject, ProjectApiError } from "./project-api";
import type { JsonObject, JsonValue, ProjectRevision } from "./project-api";
import {
  parseDecisionRoute,
  rebuildWorkflowFromDocument,
  sameTopology,
  wireKindForVisual,
} from "./workflow-edit";
import { parseChildWorkflowConfig } from "./child-workflow";
import { defaultVariableAssign, parseVariableAssign } from "./variables-edit";
import {
  isSqlExecuteActivityRef,
  parseSqlExecuteConfig,
} from "./sql-execute-edit";
import {
  isHttpActivityRef,
  isJsonMapActivityRef,
  isSqlActivityRef,
  isCalendarWaitMapping,
  parseDecisionConfig,
  parseDelayUntilConfig,
  parseHttpConfig,
  parseJsonMapConfig,
  parseApprovalAssignees,
  parseOnReject,
  parseSqlConfig,
  parseWaitConfig,
} from "./workflow-edit-wire";
import { parseRetryPolicy } from "./retry-policy";

const kinds: Record<string, VisualKind> = {
  start: "start",
  end: "end",
  approval: "approval",
  decision: "decision",
  wait: "timer",
  set_data: "update",
  child_workflow: "subworkflow",
  activity: "http",
  parallel: "parallel",
  join: "join",
};

function activityVisualKind(activityRef: unknown): VisualKind {
  if (isHttpActivityRef(activityRef)) return "http";
  if (isSqlActivityRef(activityRef)) return "sql";
  if (isSqlExecuteActivityRef(activityRef)) return "sql_execute";
  if (isJsonMapActivityRef(activityRef)) return "json_map";
  if (isBlobGetActivityRef(activityRef)) return "blob_get";
  if (isBlobPutActivityRef(activityRef)) return "blob_put";
  throw new Error();
}
function own(object: JsonObject, key: string): JsonValue | undefined {
  return Object.hasOwn(object, key) ? object[key] : undefined;
}
function copy(value: JsonObject): JsonObject {
  function check(item: unknown, depth: number): void {
    if (depth > 100) throw new Error();
    if (item === null || typeof item === "string" || typeof item === "boolean")
      return;
    if (
      typeof item === "number" &&
      Number.isFinite(item) &&
      (!Number.isInteger(item) || Number.isSafeInteger(item))
    )
      return;
    if (Array.isArray(item)) {
      for (const child of item) check(child, depth + 1);
      return;
    }
    if (!isObject(item) || Object.getPrototypeOf(item) !== Object.prototype)
      throw new Error();
    for (const child of Object.values(item)) check(child, depth + 1);
  }
  check(value, 0);
  const text = JSON.stringify(value);
  if (new TextEncoder().encode(text).byteLength > 6 * 1024 * 1024)
    throw new Error();
  return JSON.parse(text) as JsonObject;
}
function workflows(revision: ProjectRevision): JsonObject[] {
  if (
    !isObject(revision) ||
    !isObject(revision.content) ||
    revision.content.schema_version !== "0.1" ||
    !Array.isArray(revision.content.workflows) ||
    revision.content.workflows.length > 100
  )
    throw new Error();
  const ids = new Set<string>();
  return revision.content.workflows.map((value) => {
    if (
      !isObject(value) ||
      value.schema_version !== "0.1" ||
      !isIdentifier(value.workflow_id) ||
      ids.has(value.workflow_id)
    )
      throw new Error();
    ids.add(value.workflow_id);
    return value;
  });
}
function layoutNode(value: unknown): value is JsonObject & {
  label: string;
  description: string;
  x: number;
  y: number;
} {
  return (
    isObject(value) &&
    typeof value.label === "string" &&
    value.label.trim().length >= 1 &&
    value.label.trim().length <= 80 &&
    value.label === value.label.trim() &&
    typeof value.description === "string" &&
    value.description.length <= 240 &&
    typeof value.x === "number" &&
    Number.isFinite(value.x) &&
    value.x >= 80 &&
    value.x <= 1090 &&
    typeof value.y === "number" &&
    Number.isFinite(value.y) &&
    value.y >= 40 &&
    value.y <= 740
  );
}
function metadata(content: JsonObject): {
  layout: JsonObject;
  namespace: JsonObject;
  workflows: JsonObject;
} {
  const storedLayout = own(content, "layout");
  const layout = storedLayout === undefined ? {} : storedLayout;
  if (!isObject(layout)) throw new Error();
  const namespace = own(layout, "nexus_flow_designer");
  if (namespace === undefined)
    return { layout, namespace: { schema_version: "0.1" }, workflows: {} };
  if (
    !isObject(namespace) ||
    namespace.schema_version !== "0.1" ||
    !isObject(namespace.workflows) ||
    Object.keys(namespace.workflows).length > 100
  )
    throw new Error();
  for (const [id, workflow] of Object.entries(namespace.workflows)) {
    if (
      !isIdentifier(id) ||
      !isObject(workflow) ||
      !isObject(workflow.nodes) ||
      Object.keys(workflow.nodes).length > 1000
    )
      throw new Error();
    for (const [nodeId, node] of Object.entries(workflow.nodes))
      if (!isIdentifier(nodeId) || !layoutNode(node)) throw new Error();
  }
  return { layout, namespace, workflows: namespace.workflows };
}
function project(
  revision: ProjectRevision,
  workflowId: string,
): ProjectDocument {
  if (!isIdentifier(workflowId)) throw new Error();
  const workflow = workflows(revision).find(
    (value) => value.workflow_id === workflowId,
  );
  if (
    !workflow ||
    !Array.isArray(workflow.nodes) ||
    workflow.nodes.length < 2 ||
    workflow.nodes.length > 50 ||
    !Array.isArray(workflow.edges) ||
    workflow.edges.length > 200 ||
    !Array.isArray(workflow.error_routes) ||
    workflow.error_routes.length !== 0
  )
    throw new Error();
  const nodeValues = workflow.nodes;
  const stored = metadata(revision.content);
  const workflowLayout = own(stored.workflows, workflowId);
  const nodesLayout =
    isObject(workflowLayout) && isObject(workflowLayout.nodes)
      ? workflowLayout.nodes
      : {};
  if (
    nodeValues.length > 16 &&
    nodeValues.some(
      (value) =>
        !isObject(value) ||
        !isIdentifier(value.node_id) ||
        !Object.hasOwn(nodesLayout, value.node_id),
    )
  )
    throw new Error();
  const ids = new Set<string>();
  const ports = new Map<string, { inputs: string[]; outputs: string[] }>();
  const nodes: ProjectNode[] = nodeValues.map((value, index) => {
    if (
      !isObject(value) ||
      !isIdentifier(value.node_id) ||
      ids.has(value.node_id) ||
      typeof value.kind !== "string" ||
      !Object.hasOwn(kinds, value.kind) ||
      !isObject(value.named_ports) ||
      !Array.isArray(value.named_ports.inputs) ||
      !Array.isArray(value.named_ports.outputs) ||
      !value.named_ports.inputs.every(isIdentifier) ||
      !value.named_ports.outputs.every(isIdentifier) ||
      !isObject(value.input_mapping)
    )
      throw new Error();
    ids.add(value.node_id);
    ports.set(value.node_id, {
      inputs: value.named_ports.inputs as string[],
      outputs: value.named_ports.outputs as string[],
    });
    const nodeLayout = own(nodesLayout, value.node_id);
    if (nodeLayout !== undefined && !layoutNode(nodeLayout)) throw new Error();
    const activityKind =
      value.kind === "activity" ? activityVisualKind(value.activity_ref) : null;
    const route =
      value.kind === "decision" && isObject(value.input_mapping)
        ? parseDecisionRoute(value.input_mapping.route)
        : undefined;
    const decisionConfig =
      value.kind === "decision" && !route
        ? parseDecisionConfig(value.input_mapping)
        : null;
    if (
      value.kind === "decision" &&
      !route &&
      !decisionConfig &&
      (Object.hasOwn(value.input_mapping, "rules") ||
        Object.hasOwn(value.input_mapping, "default_port"))
    )
      throw new Error();
    const onReject =
      value.kind === "approval"
        ? parseOnReject(value.input_mapping)
        : undefined;
    const assigneeUserIds =
      value.kind === "approval"
        ? parseApprovalAssignees(value.input_mapping)
        : undefined;
    const waitVisual: VisualKind | null =
      value.kind === "wait"
        ? isCalendarWaitMapping(value.input_mapping)
          ? "delay_until"
          : "timer"
        : null;
    return {
      id: value.node_id,
      kind: activityKind ?? waitVisual ?? kinds[value.kind],
      label:
        nodeLayout === undefined
          ? value.node_id
          : ((nodeLayout as JsonObject).label as string),
      description:
        nodeLayout === undefined
          ? ""
          : ((nodeLayout as JsonObject).description as string),
      x:
        nodeLayout === undefined
          ? nodeValues.length <= 5
            ? 570
            : 210 + (index % 4) * 240
          : ((nodeLayout as JsonObject).x as number),
      y:
        nodeLayout === undefined
          ? nodeValues.length <= 5
            ? 140 + index * 140
            : 160 + Math.floor(index / 4) * 160
          : ((nodeLayout as JsonObject).y as number),
      ...(route ? { decisionRoute: route } : {}),
      ...(activityKind === "http"
        ? {
            http: parseHttpConfig(value.input_mapping),
            policy: parseRetryPolicy(value.policy),
          }
        : {}),
      ...(activityKind === "sql"
        ? { sql: parseSqlConfig(value.input_mapping) }
        : {}),
      ...(activityKind === "json_map"
        ? { jsonMap: parseJsonMapConfig(value.input_mapping) }
        : {}),
      ...(activityKind === "sql_execute"
        ? { sqlExecute: parseSqlExecuteConfig(value.input_mapping) }
        : {}),
      ...(activityKind === "blob_get"
        ? {
            blobGet: parseBlobGetConfig(value.input_mapping),
            policy: parseRetryPolicy(value.policy),
          }
        : {}),
      ...(activityKind === "blob_put"
        ? {
            blobPut: parseBlobPutConfig(value.input_mapping),
            policy: parseRetryPolicy(value.policy),
          }
        : {}),
      ...(decisionConfig ? { decisionConfig } : {}),
      ...(onReject ? { onReject } : {}),
      ...(assigneeUserIds ? { assigneeUserIds } : {}),
      ...(waitVisual === "timer"
        ? { wait: parseWaitConfig(value.input_mapping) }
        : {}),
      ...(waitVisual === "delay_until"
        ? { delayUntil: parseDelayUntilConfig(value.input_mapping) }
        : {}),
      ...(value.kind === "child_workflow"
        ? { childWorkflow: parseChildWorkflowConfig(value.input_mapping) }
        : {}),
      ...(value.kind === "set_data"
        ? {
            variable: (() => {
              try {
                return parseVariableAssign(value.input_mapping);
              } catch {
                // Legacy empty set_data nodes still project; authoring fills the envelope.
                return defaultVariableAssign();
              }
            })(),
          }
        : {}),
    };
  });
  const edges = workflow.edges.map((value, index) => {
    if (
      !isObject(value) ||
      !isIdentifier(value.source_node_id) ||
      !isIdentifier(value.target_node_id) ||
      !isIdentifier(value.source_port) ||
      !isIdentifier(value.target_port) ||
      !ids.has(value.source_node_id) ||
      !ids.has(value.target_node_id) ||
      !ports.get(value.source_node_id)!.outputs.includes(value.source_port) ||
      !ports.get(value.target_node_id)!.inputs.includes(value.target_port)
    )
      throw new Error();
    const source = nodes.find((node) => node.id === value.source_node_id)!;
    const target = nodes.find((node) => node.id === value.target_node_id)!;
    return {
      id: `edge-${index}`,
      source: value.source_node_id,
      target: value.target_node_id,
      ...(source.kind === "decision" || source.kind === "parallel"
        ? { label: value.source_port }
        : {}),
      ...(target.kind === "join" ? { targetPort: value.target_port } : {}),
    };
  });
  return { nodes, edges };
}

export function listWorkflows(revision: ProjectRevision): { id: string }[] {
  try {
    return workflows(revision).map((value) => ({
      id: value.workflow_id as string,
    }));
  } catch {
    throw new ProjectApiError("invalid_response");
  }
}
export function projectDocument(
  revision: ProjectRevision,
  workflowId: string,
): ProjectDocument {
  try {
    return project(revision, workflowId);
  } catch {
    throw new ProjectApiError("invalid_response");
  }
}
function writeLayoutNodes(
  content: JsonObject,
  workflowId: string,
  document: ProjectDocument,
  removeMissing: boolean,
): JsonObject {
  const stored = metadata(content);
  const workflowLayout = own(stored.workflows, workflowId);
  const prior = isObject(workflowLayout) ? workflowLayout : {};
  let nodes: JsonObject = isObject(prior.nodes) ? prior.nodes : {};
  if (removeMissing) {
    const keep = new Set(document.nodes.map((node) => node.id));
    nodes = Object.fromEntries(
      Object.entries(nodes).filter(([id]) => keep.has(id)),
    );
  }
  for (const node of document.nodes) {
    const priorNode = own(nodes, node.id);
    nodes = {
      ...nodes,
      [node.id]: {
        ...(isObject(priorNode) ? priorNode : {}),
        label: node.label,
        description: node.description,
        x: node.x,
        y: node.y,
      },
    };
  }
  return {
    ...content,
    layout: {
      ...stored.layout,
      nexus_flow_designer: {
        ...stored.namespace,
        schema_version: "0.1",
        workflows: { ...stored.workflows, [workflowId]: { ...prior, nodes } },
      },
    },
  };
}

export function withDesignerLayout(
  revision: ProjectRevision,
  workflowId: string,
  document: ProjectDocument,
): JsonObject {
  try {
    const expected = project(revision, workflowId);
    if (
      !isObject(document) ||
      !Array.isArray(document.nodes) ||
      document.nodes.length !== expected.nodes.length ||
      !Array.isArray(document.edges) ||
      JSON.stringify(document.edges) !== JSON.stringify(expected.edges)
    )
      throw new Error();
    const ids = new Set<string>();
    for (const node of document.nodes) {
      const original = expected.nodes.find((value) => value.id === node.id);
      if (
        !original ||
        ids.has(node.id) ||
        original.kind !== node.kind ||
        !layoutNode(node)
      )
        throw new Error();
      ids.add(node.id);
    }
    return writeLayoutNodes(
      copy(revision.content),
      workflowId,
      document,
      false,
    );
  } catch {
    throw new ProjectApiError("invalid_response");
  }
}

function activityUsed(content: JsonObject, activityId: string): boolean {
  return (content.workflows as JsonObject[]).some(
    (workflow) =>
      Array.isArray(workflow.nodes) &&
      workflow.nodes.some(
        (node) =>
          isObject(node) &&
          isObject(node.activity_ref) &&
          node.activity_ref.activity_id === activityId,
      ),
  );
}

function withPinnedActivityRef(
  content: JsonObject,
  pin: {
    activity_id: string;
    version: string;
    artifact_digest: string;
  },
): JsonObject {
  if (!activityUsed(content, pin.activity_id)) return content;
  const refs = Array.isArray(content.activity_refs)
    ? content.activity_refs
    : [];
  const declared = refs.some(
    (ref) =>
      isObject(ref) &&
      ref.activity_id === pin.activity_id &&
      ref.version === pin.version &&
      ref.artifact_digest === pin.artifact_digest,
  );
  return declared
    ? content
    : { ...content, activity_refs: [...refs, { ...pin }] };
}

/** The project must declare built-in activities once any workflow uses them. */
function withBuiltinActivityRefs(content: JsonObject): JsonObject {
  return withPinnedActivityRef(
    withPinnedActivityRef(
      withPinnedActivityRef(
        withPinnedActivityRef(
          withPinnedActivityRef(
            withPinnedActivityRef(content, HTTP_JSON_ACTIVITY_REF),
            BLOB_GET_ACTIVITY_REF,
          ),
          BLOB_PUT_ACTIVITY_REF,
        ),
        SQL_QUERY_ACTIVITY_REF,
      ),
      SQL_EXECUTE_ACTIVITY_REF,
    ),
    JSON_MAP_ACTIVITY_REF,
  );
}

function withConnectorConnections(
  content: JsonObject,
  activityId: string,
  connectorType: string,
): JsonObject {
  const used = new Set<string>();
  for (const workflow of content.workflows as JsonObject[]) {
    if (!Array.isArray(workflow.nodes)) continue;
    for (const node of workflow.nodes) {
      if (
        isObject(node) &&
        isObject(node.activity_ref) &&
        node.activity_ref.activity_id === activityId &&
        isObject(node.input_mapping) &&
        typeof node.input_mapping.connection_id === "string" &&
        node.input_mapping.connection_id !== ""
      )
        used.add(node.input_mapping.connection_id);
    }
  }
  const declared = Array.isArray(content.connections)
    ? content.connections
    : [];
  const known = new Set(
    declared.map((item) => (isObject(item) ? item.connection_id : undefined)),
  );
  const missing = [...used].filter((id) => !known.has(id)).sort();
  if (!missing.length) return content;
  return {
    ...content,
    connections: [
      ...declared,
      ...missing.map((connection_id) => ({
        connection_id,
        connector_type: connectorType,
        configuration_schema: { type: "object" },
      })),
    ],
  };
}

/** Every connection an HTTP step names must also be declared by the project. */
function withHttpConnections(content: JsonObject): JsonObject {
  return withConnectorConnections(
    content,
    HTTP_JSON_ACTIVITY_REF.activity_id,
    "http",
  );
}

function withBlobConnections(content: JsonObject): JsonObject {
  return withConnectorConnections(
    withConnectorConnections(
      content,
      BLOB_GET_ACTIVITY_REF.activity_id,
      "blob",
    ),
    BLOB_PUT_ACTIVITY_REF.activity_id,
    "blob",
  );
}

function withSqlConnections(content: JsonObject): JsonObject {
  return withConnectorConnections(
    withConnectorConnections(
      content,
      SQL_QUERY_ACTIVITY_REF.activity_id,
      "sql",
    ),
    SQL_EXECUTE_ACTIVITY_REF.activity_id,
    "sql",
  );
}

/** Rewrite one workflow's executable graph and preserve layout for other workflows. */
export function withExecutableWorkflow(
  revision: ProjectRevision,
  workflowId: string,
  document: ProjectDocument,
): JsonObject {
  try {
    if (!isIdentifier(workflowId) || !isObject(document)) throw new Error();
    for (const node of document.nodes) {
      if (!layoutNode(node) || !wireKindForVisual(node.kind)) throw new Error();
    }
    const content = copy(revision.content);
    const listed = workflows({ ...revision, content });
    const index = listed.findIndex((value) => value.workflow_id === workflowId);
    if (index < 0) throw new Error();
    const rebuilt = rebuildWorkflowFromDocument(listed[index], document);
    const nextWorkflows = listed.map((value, current) =>
      current === index ? rebuilt : value,
    );
    const withWorkflows: JsonObject = withSqlConnections(
      withBlobConnections(
        withHttpConnections(
          withBuiltinActivityRefs({
            ...content,
            workflows: nextWorkflows,
          }),
        ),
      ),
    );
    const withLayout = writeLayoutNodes(
      withWorkflows,
      workflowId,
      document,
      true,
    );
    // Ensure the rewritten graph still projects with the staged layout.
    project({ ...revision, content: withLayout }, workflowId);
    return withLayout;
  } catch {
    throw new ProjectApiError("invalid_response");
  }
}

export function projectContentForSave(
  revision: ProjectRevision,
  workflowId: string,
  document: ProjectDocument,
  baseline: ProjectDocument,
): { content: JsonObject; executable: boolean } {
  if (sameTopology(baseline, document)) {
    return {
      content: withDesignerLayout(revision, workflowId, document),
      executable: false,
    };
  }
  return {
    content: withExecutableWorkflow(revision, workflowId, document),
    executable: true,
  };
}
