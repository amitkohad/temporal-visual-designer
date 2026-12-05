/**
 * Invoke Child Workflow (proof.v1): wire kind `child_workflow`, visual `subworkflow`.
 * Same-project workflow binding + await/abandon completion. ADR 0073 rejects this
 * kind under graph.v1 — keep authoring on the proof path until a follow-on ADR.
 */
import type { ProjectDocument, ProjectNode } from "./model";
import { isIdentifier, isObject, type JsonObject } from "./project-api";

export type ChildCompletion = "await" | "abandon";

export type ChildWorkflowConfig = {
  /** Target workflow_id in the same project (activated with the parent release). */
  workflowId: string;
  /**
   * Temporal completion policy for the thin slice:
   * - await: execute_child_workflow (failure propagates; parent cancel requests child cancel)
   * - abandon: start_child_workflow + ParentClosePolicy.ABANDON (fire-and-forget)
   */
  completion: ChildCompletion;
  /** Literal JSON object passed as the child workflow input (no bindings/expressions). */
  input: Record<string, unknown>;
};

export function defaultChildWorkflowConfig(
  workflowId = "",
): ChildWorkflowConfig {
  return { workflowId, completion: "await", input: {} };
}

export function childWorkflowConfigProblem(
  config: ChildWorkflowConfig,
  workflowIds: readonly string[],
  currentWorkflowId: string,
): string | null {
  if (!isIdentifier(config.workflowId))
    return "Select a workflow in this project to invoke.";
  if (config.workflowId === currentWorkflowId)
    return "A child workflow cannot invoke its own workflow (direct recursion).";
  if (workflowIds.length > 0 && !workflowIds.includes(config.workflowId))
    return "Select a workflow that exists in this project.";
  if (config.completion !== "await" && config.completion !== "abandon")
    return "Choose await or abandon completion.";
  if (!isObject(config.input) || Array.isArray(config.input))
    return "Child input must be a JSON object.";
  return null;
}

/** Parse wire `input_mapping` for a child_workflow node. */
export function parseChildWorkflowConfig(mapping: unknown): ChildWorkflowConfig {
  if (!isObject(mapping)) throw new Error();
  // Empty workflow_id is allowed on freshly inserted (not yet configured) steps so
  // save/reload projection does not fail; apply/start still require a real id.
  const workflowId = mapping.workflow_id;
  if (typeof workflowId !== "string") throw new Error();
  if (workflowId !== "" && !isIdentifier(workflowId)) throw new Error();
  const completion =
    mapping.completion === "abandon"
      ? "abandon"
      : mapping.completion === "await" || mapping.completion === undefined
        ? "await"
        : null;
  if (completion === null) throw new Error();
  let input: Record<string, unknown> = {};
  if (Object.hasOwn(mapping, "input")) {
    if (!isObject(mapping.input) || Array.isArray(mapping.input)) throw new Error();
    input = mapping.input as Record<string, unknown>;
  }
  return { workflowId, completion, input };
}

export function childWorkflowMappingFields(
  config: ChildWorkflowConfig,
): JsonObject {
  return {
    workflow_id: config.workflowId,
    completion: config.completion,
    input: config.input,
  };
}

export function setChildWorkflowConfig(
  document: ProjectDocument,
  nodeId: string,
  config: ChildWorkflowConfig,
  workflowIds: readonly string[],
  currentWorkflowId: string,
):
  | { ok: true; document: ProjectDocument; selectedId: string }
  | { ok: false; message: string } {
  const node = document.nodes.find((item) => item.id === nodeId);
  if (!node || node.kind !== "subworkflow")
    return { ok: false, message: "Select an Invoke Child Workflow step." };
  const problem = childWorkflowConfigProblem(
    config,
    workflowIds,
    currentWorkflowId,
  );
  if (problem) return { ok: false, message: problem };
  return {
    ok: true,
    selectedId: nodeId,
    document: {
      nodes: document.nodes.map((item) =>
        item.id === nodeId ? { ...item, childWorkflow: { ...config } } : item,
      ),
      edges: document.edges,
    },
  };
}

export function childWorkflowWireNode(
  node: ProjectNode,
  existing: JsonObject | undefined,
): JsonObject {
  const config = node.childWorkflow ?? defaultChildWorkflowConfig();
  const base: JsonObject = existing
    ? { ...existing }
    : { activity_ref: null, maximum_iterations: null, policy: null };
  const prior =
    existing && isObject(existing.input_mapping)
      ? { ...(existing.input_mapping as JsonObject) }
      : {};
  return {
    ...base,
    node_id: node.id,
    kind: "child_workflow",
    named_ports: { inputs: ["in"], outputs: ["out"] },
    input_mapping: {
      ...prior,
      ...childWorkflowMappingFields(config),
    },
  };
}

export function defaultChildWireNode(nodeId: string): JsonObject {
  if (!isIdentifier(nodeId)) throw new Error("invalid node id");
  return {
    node_id: nodeId,
    kind: "child_workflow",
    named_ports: { inputs: ["in"], outputs: ["out"] },
    input_mapping: childWorkflowMappingFields(defaultChildWorkflowConfig()),
  };
}
