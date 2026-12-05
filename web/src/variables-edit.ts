/**
 * Workflow Variables authoring (`set_data` / visual `update`).
 * Declares a schema-typed workflow variable and assigns from a literal or a
 * prior input/step path (same vocabulary as `$binding` sources). proof.v1 and
 * graph.v1 still reject executing `set_data`; this is Designer authoring only.
 */
import type {
  DesignerEdge,
  ProjectDocument,
  ProjectNode,
  VariableAssignConfig,
  VariableValueSource,
  VariableValueType,
} from "./model";
import { isIdentifier, isObject, type JsonObject } from "./project-api";

export type { VariableAssignConfig, VariableValueSource, VariableValueType };
export const VARIABLE_SCHEMA_VERSION = "0.1" as const;
export const VARIABLE_VALUE_TYPES: readonly VariableValueType[] = [
  "string",
  "number",
  "integer",
  "boolean",
];

const SECRET_NAME =
  /(secret|password|passwd|token|credential|api[_-]?key)/i;
const MAX_POINTER_DEPTH = 8;
const MAX_LITERAL_LENGTH = 256;
const clamp = (value: number, minimum: number, maximum: number): number =>
  Math.max(minimum, Math.min(maximum, value));

export function defaultVariableAssign(): VariableAssignConfig {
  return {
    name: "status",
    valueType: "string",
    source: { kind: "literal", value: "" },
  };
}

export function isJsonPointer(value: unknown): value is string {
  if (typeof value !== "string" || value === "" || !value.startsWith("/"))
    return false;
  if (value.split("/").length - 1 > MAX_POINTER_DEPTH) return false;
  return !/~(?![01])/.test(value);
}

export function variableAssignProblem(
  config: VariableAssignConfig,
): string | null {
  if (!isIdentifier(config.name))
    return "Variable name must be a stable identifier.";
  if (SECRET_NAME.test(config.name))
    return "Variable names must not look like secrets (no password/token/credential fields).";
  if (!VARIABLE_VALUE_TYPES.includes(config.valueType))
    return "Choose a schema type: string, number, integer, or boolean.";
  const { source } = config;
  if (source.kind === "literal") {
    if (config.valueType === "string") {
      if (typeof source.value !== "string")
        return "String variables require a string literal.";
      if (source.value.length > MAX_LITERAL_LENGTH)
        return `String literals are limited to ${MAX_LITERAL_LENGTH} characters.`;
    } else if (config.valueType === "boolean") {
      if (typeof source.value !== "boolean")
        return "Boolean variables require a true/false literal.";
    } else if (config.valueType === "integer") {
      if (
        typeof source.value !== "number" ||
        !Number.isInteger(source.value) ||
        !Number.isSafeInteger(source.value)
      )
        return "Integer variables require a safe integer literal.";
    } else if (
      typeof source.value !== "number" ||
      !Number.isFinite(source.value)
    ) {
      return "Number variables require a finite numeric literal.";
    }
    return null;
  }
  if (source.kind === "input") {
    if (!isJsonPointer(source.path))
      return "Input source path must be a JSON Pointer (for example /employee).";
    return null;
  }
  if (source.kind === "step") {
    if (!isIdentifier(source.nodeId))
      return "Choose a prior step whose output supplies the value.";
    if (!isJsonPointer(source.path))
      return "Step source path must be a JSON Pointer (for example /status_code).";
    return null;
  }
  return "Choose a literal, workflow input, or prior step source.";
}

export function variableMappingFields(
  config: VariableAssignConfig,
): JsonObject {
  const problem = variableAssignProblem(config);
  if (problem) throw new Error(problem);
  let source: JsonObject;
  if (config.source.kind === "literal") {
    source = { kind: "literal", value: config.source.value };
  } else if (config.source.kind === "input") {
    source = { kind: "input", path: config.source.path };
  } else {
    source = {
      kind: "step",
      node_id: config.source.nodeId,
      path: config.source.path,
    };
  }
  return {
    schema_version: VARIABLE_SCHEMA_VERSION,
    name: config.name,
    value_type: config.valueType,
    source,
  };
}

export function parseVariableAssign(
  mapping: unknown,
): VariableAssignConfig {
  if (!isObject(mapping)) throw new Error();
  if (mapping.schema_version !== VARIABLE_SCHEMA_VERSION) throw new Error();
  if (typeof mapping.name !== "string" || !isIdentifier(mapping.name))
    throw new Error();
  if (SECRET_NAME.test(mapping.name)) throw new Error();
  if (
    mapping.value_type !== "string" &&
    mapping.value_type !== "number" &&
    mapping.value_type !== "integer" &&
    mapping.value_type !== "boolean"
  )
    throw new Error();
  if (!isObject(mapping.source)) throw new Error();
  let source: VariableValueSource;
  if (mapping.source.kind === "literal") {
    const value = mapping.source.value;
    if (
      !(
        typeof value === "string" ||
        typeof value === "number" ||
        typeof value === "boolean"
      )
    )
      throw new Error();
    source = { kind: "literal", value };
  } else if (mapping.source.kind === "input") {
    if (!isJsonPointer(mapping.source.path)) throw new Error();
    source = { kind: "input", path: mapping.source.path };
  } else if (mapping.source.kind === "step") {
    if (
      typeof mapping.source.node_id !== "string" ||
      !isIdentifier(mapping.source.node_id) ||
      !isJsonPointer(mapping.source.path)
    )
      throw new Error();
    source = {
      kind: "step",
      nodeId: mapping.source.node_id,
      path: mapping.source.path,
    };
  } else {
    throw new Error();
  }
  const config: VariableAssignConfig = {
    name: mapping.name,
    valueType: mapping.value_type,
    source,
  };
  if (variableAssignProblem(config)) throw new Error();
  return config;
}

export function setVariableAssign(
  document: ProjectDocument,
  nodeId: string,
  config: VariableAssignConfig,
):
  | { ok: true; document: ProjectDocument; selectedId: string }
  | { ok: false; message: string } {
  const node = document.nodes.find((item) => item.id === nodeId);
  if (!node || node.kind !== "update")
    return { ok: false, message: "Select a Variables assign step." };
  if (config.source.kind === "step") {
    const stepId = config.source.nodeId;
    if (!document.nodes.some((item) => item.id === stepId))
      return {
        ok: false,
        message: "The selected prior step is not on this workflow.",
      };
  }
  const problem = variableAssignProblem(config);
  if (problem) return { ok: false, message: problem };
  return {
    ok: true,
    selectedId: nodeId,
    document: {
      nodes: document.nodes.map((item) =>
        item.id === nodeId ? { ...item, variable: config } : item,
      ),
      edges: document.edges,
    },
  };
}

function allocateUpdateId(document: ProjectDocument): string {
  let sequence = 1;
  while (
    document.nodes.some((node) => node.id === `update-${sequence}`) ||
    document.edges.some(
      (edge) =>
        edge.id === `update-${sequence}-next` ||
        edge.id.startsWith(`update-${sequence}-`),
    )
  )
    sequence += 1;
  return `update-${sequence}`;
}

/** Insert a linear Variables (`set_data`) assign step after a single-out edge. */
export function insertSetDataStep(
  document: ProjectDocument,
  afterId: string,
):
  | { ok: true; document: ProjectDocument; selectedId: string }
  | { ok: false; message: string } {
  if (document.nodes.length >= 50)
    return { ok: false, message: "Workflows are limited to 50 steps." };
  const source = document.nodes.find((node) => node.id === afterId);
  const outgoing = document.edges.filter((edge) => edge.source === afterId);
  if (!source || source.kind === "end" || outgoing.length !== 1) {
    return {
      ok: false,
      message:
        "Select a step with exactly one outgoing path to insert Variables after it.",
    };
  }
  const edge = outgoing[0]!;
  const id = allocateUpdateId(document);
  const variable = defaultVariableAssign();
  const node: ProjectNode = {
    id,
    kind: "update",
    label: "Set variable",
    description: "Schema-typed workflow variable (proof.v1 authoring)",
    x: clamp(source.x + 120, 80, 1090),
    y: clamp(source.y + 96, 40, 740),
    variable,
  };
  const { targetPort, ...retargeted } = edge;
  const nextEdge: DesignerEdge = {
    id: `${id}-next`,
    source: id,
    target: edge.target,
    ...(targetPort ? { targetPort } : {}),
  };
  return {
    ok: true,
    selectedId: id,
    document: {
      nodes: [...document.nodes, node],
      edges: [
        ...document.edges.map((item) =>
          item.id === edge.id ? { ...retargeted, target: id } : item,
        ),
        nextEdge,
      ],
    },
  };
}

/** Activity / HTTP nodes that can supply a step-output binding. */
export function priorStepOptions(
  document: ProjectDocument,
  beforeNodeId: string,
): ProjectNode[] {
  return document.nodes.filter(
    (node) =>
      node.id !== beforeNodeId &&
      (node.kind === "http" ||
        node.kind === "approval" ||
        node.kind === "reference" ||
        node.kind === "update"),
  );
}
