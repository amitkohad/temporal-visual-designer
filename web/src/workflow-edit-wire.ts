/** graph.v1 wire <-> Designer config mapping (ADR 0073). Pure; shapes mirror graph-contract. */
import {
  HTTP_JSON_ACTIVITY_REF,
  JSON_MAP_ACTIVITY_REF,
  SQL_QUERY_ACTIVITY_REF,
} from "./graph-contract";
import type {
  ApprovalOnReject,
  ConditionLiteral,
  ConditionOperand,
  ConditionOperator,
  DecisionConfig,
  DecisionRule,
  HttpMethod,
  DelayUntilConfig,
  HttpNodeConfig,
  JsonFieldMapping,
  JsonMapNodeConfig,
  SqlNodeConfig,
} from "./model";
import {
  isIdentifier,
  isObject,
  type JsonObject,
  type JsonValue,
} from "./project-api";

export const HTTP_METHODS: readonly HttpMethod[] = [
  "GET",
  "HEAD",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "OPTIONS",
];
export const CONDITION_OPERATORS: readonly ConditionOperator[] = [
  "eq",
  "ne",
  "gt",
  "gte",
  "lt",
  "lte",
  "in",
];
const ORDERING: readonly ConditionOperator[] = ["gt", "gte", "lt", "lte"];
export const FIXTURE_DIGEST = /^sha256:[0-9a-f]{64}$/;
export const HTTP_PATH = /^\/([^/].*)?$/;
export const MAX_RULES = 8;
export const MIN_BRANCHES = 2;
export const MAX_BRANCHES = 8;
const MAX_POINTER_DEPTH = 8;
const MAX_LITERAL_LENGTH = 256;
const MAX_IN_ITEMS = 16;

export const BRANCH_PORT = /^branch_([1-9][0-9]*)$/;

export function branchNumber(port: string): number {
  const match = BRANCH_PORT.exec(port);
  return match ? Number(match[1]) : Number.POSITIVE_INFINITY;
}

export function isHttpActivityRef(value: unknown): boolean {
  return (
    isObject(value) &&
    value.activity_id === HTTP_JSON_ACTIVITY_REF.activity_id &&
    value.version === HTTP_JSON_ACTIVITY_REF.version &&
    value.artifact_digest === HTTP_JSON_ACTIVITY_REF.artifact_digest
  );
}

export function isSqlActivityRef(value: unknown): boolean {
  return (
    isObject(value) &&
    value.activity_id === SQL_QUERY_ACTIVITY_REF.activity_id &&
    value.version === SQL_QUERY_ACTIVITY_REF.version &&
    value.artifact_digest === SQL_QUERY_ACTIVITY_REF.artifact_digest
  );
}

export function isJsonMapActivityRef(value: unknown): boolean {
  return (
    isObject(value) &&
    value.activity_id === JSON_MAP_ACTIVITY_REF.activity_id &&
    value.version === JSON_MAP_ACTIVITY_REF.version &&
    value.artifact_digest === JSON_MAP_ACTIVITY_REF.artifact_digest
  );
}

/** Non-empty RFC 6901 pointer with escaped ~0/~1 tokens (ADR 0077). */
export const JSON_MAP_POINTER = /^(\/([^/~]|~0|~1)+)+$/;
export const MAX_JSON_MAP_MAPPINGS = 50;

export function isJsonPointer(value: unknown): value is string {
  if (typeof value !== "string" || value === "" || !value.startsWith("/"))
    return false;
  if (value.split("/").length - 1 > MAX_POINTER_DEPTH) return false;
  return !/~(?![01])/.test(value);
}

export function isLiteral(value: unknown): value is ConditionLiteral {
  return (
    (typeof value === "string" && value.length <= MAX_LITERAL_LENGTH) ||
    (typeof value === "number" && Number.isFinite(value)) ||
    typeof value === "boolean"
  );
}

export function httpConfigProblem(config: HttpNodeConfig): string | null {
  if (!isIdentifier(config.connectionId))
    return "Choose a connection with a mock fixture.";
  if (!isIdentifier(config.connectionRevision))
    return "Choose a connection revision.";
  if (!FIXTURE_DIGEST.test(config.fixtureDigest))
    return "The selected connection has no mock fixture digest.";
  if (!HTTP_METHODS.includes(config.method)) return "Choose an HTTP method.";
  if (
    config.path.length > 4096 ||
    !HTTP_PATH.test(config.path) ||
    /[\s?#\\]/.test(config.path)
  )
    return "Path must start with a single / and contain no spaces, query or fragment.";
  if (config.jsonBody !== null) {
    if (!isObject(config.jsonBody)) return "JSON body must be an object.";
    if (config.method === "GET" || config.method === "HEAD")
      return `${config.method} requests cannot include a JSON body.`;
  }
  return null;
}

export function defaultHttpConfig(): HttpNodeConfig {
  return {
    connectionId: "",
    connectionRevision: "",
    fixtureDigest: "",
    method: "GET",
    path: "/",
    jsonBody: null,
  };
}

/** Best effort: unknown/invalid wire content still opens so backend validation can flag it. */
export function parseHttpConfig(mapping: unknown): HttpNodeConfig {
  const value = isObject(mapping) ? mapping : {};
  return {
    connectionId:
      typeof value.connection_id === "string" ? value.connection_id : "",
    connectionRevision:
      typeof value.connection_revision === "string"
        ? value.connection_revision
        : "",
    fixtureDigest:
      typeof value.fixture_digest === "string" ? value.fixture_digest : "",
    method: HTTP_METHODS.includes(value.method as HttpMethod)
      ? (value.method as HttpMethod)
      : "GET",
    path: typeof value.path === "string" ? value.path : "/",
    jsonBody: isObject(value.json_body) ? { ...value.json_body } : null,
  };
}

export function httpMappingFields(config: HttpNodeConfig): JsonObject {
  return {
    connection_id: config.connectionId,
    connection_revision: config.connectionRevision,
    execution_mode: "mock",
    fixture_digest: config.fixtureDigest,
    method: config.method,
    path: config.path,
    json_body: config.jsonBody as JsonObject | null,
  };
}

export function sqlConfigProblem(config: SqlNodeConfig): string | null {
  if (!isIdentifier(config.connectionId))
    return "Choose a SQL connection with a mock fixture.";
  if (!isIdentifier(config.connectionRevision))
    return "Choose a SQL connection revision.";
  if (!FIXTURE_DIGEST.test(config.fixtureDigest))
    return "The selected connection has no mock fixture digest.";
  if (
    typeof config.statement !== "string" ||
    !config.statement.trim() ||
    config.statement.length > 65536
  )
    return "Enter a parameterized READ SQL statement.";
  if (
    config.parameters !== null &&
    !(isObject(config.parameters) || Array.isArray(config.parameters))
  )
    return "Parameters must be a JSON object or array.";
  if (
    !Number.isInteger(config.maxRows) ||
    config.maxRows < 1 ||
    config.maxRows > 1000
  )
    return "max_rows must be an integer from 1 to 1000.";
  if (
    !Number.isInteger(config.maxCellChars) ||
    config.maxCellChars < 1 ||
    config.maxCellChars > 4096
  )
    return "max_cell_chars must be an integer from 1 to 4096.";
  return null;
}

export function defaultSqlConfig(): SqlNodeConfig {
  return {
    connectionId: "",
    connectionRevision: "",
    fixtureDigest: "",
    statement: "SELECT 1",
    parameters: {},
    maxRows: 100,
    maxCellChars: 256,
  };
}

export function parseSqlConfig(mapping: unknown): SqlNodeConfig {
  const value = isObject(mapping) ? mapping : {};
  const parameters =
    Array.isArray(value.parameters) || isObject(value.parameters)
      ? (value.parameters as Record<string, unknown> | unknown[])
      : {};
  return {
    connectionId:
      typeof value.connection_id === "string" ? value.connection_id : "",
    connectionRevision:
      typeof value.connection_revision === "string"
        ? value.connection_revision
        : "",
    fixtureDigest:
      typeof value.fixture_digest === "string" ? value.fixture_digest : "",
    statement:
      typeof value.statement === "string" ? value.statement : "SELECT 1",
    parameters,
    maxRows:
      typeof value.max_rows === "number" && Number.isInteger(value.max_rows)
        ? value.max_rows
        : 100,
    maxCellChars:
      typeof value.max_cell_chars === "number" &&
      Number.isInteger(value.max_cell_chars)
        ? value.max_cell_chars
        : 256,
  };
}

export function sqlMappingFields(config: SqlNodeConfig): JsonObject {
  return {
    connection_id: config.connectionId,
    connection_revision: config.connectionRevision,
    execution_mode: "mock",
    fixture_digest: config.fixtureDigest,
    statement: config.statement,
    parameters: (config.parameters ?? {}) as JsonValue,
    max_rows: config.maxRows,
    max_cell_chars: config.maxCellChars,
  };
}

export function jsonMapConfigProblem(config: JsonMapNodeConfig): string | null {
  if (!FIXTURE_DIGEST.test(config.fixtureDigest))
    return "Enter the expected result digest (sha256:…).";
  if (!isObject(config.source)) return "Source must be a JSON object.";
  if (
    !Array.isArray(config.mappings) ||
    config.mappings.length < 1 ||
    config.mappings.length > MAX_JSON_MAP_MAPPINGS
  )
    return "Provide between 1 and 50 field mappings.";
  const targets = new Set<string>();
  for (const mapping of config.mappings) {
    if (
      typeof mapping.sourcePath !== "string" ||
      !JSON_MAP_POINTER.test(mapping.sourcePath) ||
      mapping.sourcePath.length > 1024
    )
      return "Each source_path must be a non-empty JSON Pointer.";
    if (
      typeof mapping.targetPath !== "string" ||
      !JSON_MAP_POINTER.test(mapping.targetPath) ||
      mapping.targetPath.length > 1024
    )
      return "Each target_path must be a non-empty JSON Pointer.";
    if (targets.has(mapping.targetPath))
      return "Mapping target paths must be unique.";
    targets.add(mapping.targetPath);
  }
  return null;
}

export function defaultJsonMapConfig(): JsonMapNodeConfig {
  return {
    fixtureDigest: "",
    source: { user: { email: "a@example.test", name: "Ada" } },
    mappings: [
      { sourcePath: "/user/email", targetPath: "/email" },
      { sourcePath: "/user/name", targetPath: "/full_name" },
    ],
  };
}

function parseJsonFieldMapping(value: unknown): JsonFieldMapping | null {
  if (!isObject(value)) return null;
  if (
    typeof value.source_path !== "string" ||
    typeof value.target_path !== "string"
  )
    return null;
  return { sourcePath: value.source_path, targetPath: value.target_path };
}

export function parseJsonMapConfig(mapping: unknown): JsonMapNodeConfig {
  const value = isObject(mapping) ? mapping : {};
  const mappings = Array.isArray(value.mappings)
    ? value.mappings
        .map(parseJsonFieldMapping)
        .filter((item): item is JsonFieldMapping => item !== null)
    : defaultJsonMapConfig().mappings;
  return {
    fixtureDigest:
      typeof value.fixture_digest === "string" ? value.fixture_digest : "",
    source: isObject(value.source)
      ? { ...value.source }
      : defaultJsonMapConfig().source,
    mappings: mappings.length ? mappings : defaultJsonMapConfig().mappings,
  };
}

export function jsonMapMappingFields(config: JsonMapNodeConfig): JsonObject {
  return {
    execution_mode: "mock",
    fixture_digest: config.fixtureDigest,
    source: config.source as JsonObject,
    mappings: config.mappings.map((item) => ({
      source_path: item.sourcePath,
      target_path: item.targetPath,
    })),
  };
}

function parseOperand(value: unknown): ConditionOperand | null {
  if (!isObject(value)) return null;
  if (value.kind === "input" && typeof value.pointer === "string")
    return { kind: "input", pointer: value.pointer };
  if (value.kind === "status_code" && typeof value.node_id === "string")
    return { kind: "status_code", nodeId: value.node_id };
  if (value.kind === "approval_outcome" && typeof value.node_id === "string")
    return { kind: "approval_outcome", nodeId: value.node_id };
  return null;
}

export function operandToWire(operand: ConditionOperand): JsonObject {
  return operand.kind === "input"
    ? { kind: "input", pointer: operand.pointer }
    : { kind: operand.kind, node_id: operand.nodeId };
}

export function parseDecisionConfig(mapping: unknown): DecisionConfig | null {
  if (!isObject(mapping) || !Array.isArray(mapping.rules)) return null;
  const defaultPort =
    typeof mapping.default_port === "string" ? mapping.default_port : "";
  const rules: DecisionRule[] = [];
  for (const raw of mapping.rules) {
    if (!isObject(raw) || typeof raw.port !== "string" || !isObject(raw.when))
      return null;
    const left = parseOperand(raw.when.left);
    const op = raw.when.op;
    const right = raw.when.right;
    if (!left || !CONDITION_OPERATORS.includes(op as ConditionOperator))
      return null;
    if (Array.isArray(right)) {
      if (op !== "in" || !right.every(isLiteral)) return null;
    } else if (!isLiteral(right)) return null;
    rules.push({
      port: raw.port,
      left,
      op: op as ConditionOperator,
      right: Array.isArray(right) ? [...right] : (right as ConditionLiteral),
    });
  }
  return { rules, defaultPort };
}

export function decisionMappingFields(config: DecisionConfig): JsonObject {
  return {
    rules: config.rules.map((rule) => ({
      port: rule.port,
      when: {
        left: operandToWire(rule.left),
        op: rule.op,
        right: Array.isArray(rule.right) ? [...rule.right] : rule.right,
      },
    })),
    default_port: config.defaultPort,
  };
}

export function decisionPorts(config: DecisionConfig): string[] {
  return [...config.rules.map((rule) => rule.port), config.defaultPort];
}

export function ruleProblem(rule: DecisionRule): string | null {
  if (!isIdentifier(rule.port))
    return "Branch names use letters, digits, dot, dash or underscore.";
  if (rule.left.kind === "input") {
    if (!isJsonPointer(rule.left.pointer))
      return "Input pointer must be a JSON Pointer such as /amount (at most 8 levels).";
  } else if (!isIdentifier(rule.left.nodeId)) {
    return "Choose the step this condition reads.";
  }
  if (rule.op === "in") {
    if (
      !Array.isArray(rule.right) ||
      rule.right.length < 1 ||
      rule.right.length > MAX_IN_ITEMS ||
      !rule.right.every(isLiteral)
    )
      return "The in operator needs 1 to 16 values.";
    return null;
  }
  if (Array.isArray(rule.right) || !isLiteral(rule.right))
    return "Enter a single text, number or true/false value.";
  if (ORDERING.includes(rule.op) && typeof rule.right !== "number")
    return "Ordering operators need a number.";
  return null;
}

export function decisionConfigProblem(config: DecisionConfig): string | null {
  if (config.rules.length < 1 || config.rules.length > MAX_RULES)
    return "A decision needs 1 to 8 rules.";
  if (!isIdentifier(config.defaultPort))
    return "A default branch is required; use letters, digits, dot, dash or underscore.";
  const ports = decisionPorts(config);
  if (new Set(ports).size !== ports.length)
    return "Branch names, including the default, must be distinct.";
  for (const rule of config.rules) {
    const problem = ruleProblem(rule);
    if (problem) return problem;
  }
  return null;
}

export function parseOnReject(mapping: unknown): ApprovalOnReject | undefined {
  if (!isObject(mapping)) return undefined;
  return mapping.on_reject === "fail" || mapping.on_reject === "continue"
    ? mapping.on_reject
    : undefined;
}

/** `human_task.user_ids` when present and well-formed; otherwise undefined. */
export function parseApprovalAssignees(mapping: unknown): string[] | undefined {
  if (!isObject(mapping) || !isObject(mapping.human_task)) return undefined;
  const userIds = mapping.human_task.user_ids;
  if (
    !Array.isArray(userIds) ||
    userIds.length < 1 ||
    userIds.length > 16 ||
    !userIds.every(
      (id): id is string => typeof id === "string" && isIdentifier(id),
    ) ||
    new Set(userIds).size !== userIds.length
  )
    return undefined;
  return [...userIds];
}

/** proof.v1 wait `input_mapping.seconds` (0–86400 inclusive). */
export function parseWaitConfig(mapping: unknown): { seconds: number } {
  if (!isObject(mapping)) throw new Error();
  const seconds = mapping.seconds;
  if (
    typeof seconds === "boolean" ||
    typeof seconds !== "number" ||
    !Number.isFinite(seconds) ||
    seconds < 0 ||
    seconds > 86400
  )
    throw new Error();
  return { seconds };
}

/** Naive local wall clock YYYY-MM-DDTHH:MM:SS (ADR 0079). */
export const DELAY_UNTIL_WALL = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/;
export const DELAY_UNTIL_TIMEZONE = /^[A-Za-z0-9_+\-]+(?:\/[A-Za-z0-9_+\-]+)*$/;

export function isCalendarWaitMapping(mapping: unknown): boolean {
  return isObject(mapping) && typeof mapping.until === "string";
}

export function delayUntilConfigProblem(
  config: DelayUntilConfig,
): string | null {
  if (
    typeof config.until !== "string" ||
    !DELAY_UNTIL_WALL.test(config.until) ||
    Number.isNaN(Date.parse(`${config.until}Z`))
  )
    return "Enter until as YYYY-MM-DDTHH:MM:SS (no timezone offset).";
  if (
    typeof config.timezone !== "string" ||
    !config.timezone ||
    config.timezone.length > 64 ||
    !DELAY_UNTIL_TIMEZONE.test(config.timezone)
  )
    return "Enter an IANA timezone id (for example UTC or Asia/Kolkata).";
  return null;
}

export function defaultDelayUntilConfig(): DelayUntilConfig {
  return {
    until: "2099-01-01T09:00:00",
    timezone: "UTC",
  };
}

export function parseDelayUntilConfig(mapping: unknown): DelayUntilConfig {
  if (!isObject(mapping)) throw new Error();
  if (typeof mapping.until !== "string" || typeof mapping.timezone !== "string")
    throw new Error();
  const config = {
    until: mapping.until,
    timezone: mapping.timezone,
  };
  if (delayUntilConfigProblem(config)) throw new Error();
  return config;
}

export function delayUntilMappingFields(config: DelayUntilConfig): JsonObject {
  return {
    until: config.until,
    timezone: config.timezone,
  };
}

/** Parses a literal typed by an author: true/false, numbers, quoted text, else text. */
export function parseLiteralText(raw: string): ConditionLiteral {
  const text = raw.trim();
  if (text === "true") return true;
  if (text === "false") return false;
  if (text !== "" && /^-?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(text)) {
    const value = Number(text);
    if (Number.isFinite(value)) return value;
  }
  if (text.length >= 2 && text.startsWith('"') && text.endsWith('"')) {
    try {
      const parsed: unknown = JSON.parse(text);
      if (typeof parsed === "string") return parsed;
    } catch {
      return text.slice(1, -1);
    }
  }
  return text;
}

export function formatLiteral(value: ConditionLiteral): string {
  return typeof value === "string" && parseLiteralText(value) !== value
    ? JSON.stringify(value)
    : String(value);
}

export function formatRight(value: ConditionLiteral | ConditionLiteral[]) {
  return Array.isArray(value)
    ? value.map(formatLiteral).join(", ")
    : formatLiteral(value);
}

export function parseRightText(
  op: ConditionOperator,
  raw: string,
): ConditionLiteral | ConditionLiteral[] {
  if (op !== "in") return parseLiteralText(raw);
  return raw
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item !== "")
    .map(parseLiteralText);
}

export type DesignerRuntimeVersion = "proof.v1" | "graph.v1";

/**
 * graph.v1 is selected only for workflows with a decision, parallel or join node (ADR 0073 section 2).
 * A workflow with just the built-in HTTP activity stays proof.v1: the proof workflow dispatches
 * activity steps generically.
 */
export function runtimeVersionForWorkflow(
  workflow: unknown,
): DesignerRuntimeVersion {
  if (!isObject(workflow) || !Array.isArray(workflow.nodes)) return "proof.v1";
  return workflow.nodes.some(
    (node) =>
      isObject(node) &&
      (node.kind === "decision" ||
        node.kind === "parallel" ||
        node.kind === "join"),
  )
    ? "graph.v1"
    : "proof.v1";
}

/** Maps located validation issue paths (/workflows/i/nodes/j/...) to node ids of one workflow. */
export function issueNodeIds(
  content: unknown,
  workflowId: string,
  issues: { path: string }[],
): Record<string, number> {
  const out: Record<string, number> = {};
  if (!isObject(content) || !Array.isArray(content.workflows)) return out;
  const index = content.workflows.findIndex(
    (workflow) => isObject(workflow) && workflow.workflow_id === workflowId,
  );
  if (index < 0) return out;
  const workflow = content.workflows[index];
  if (!isObject(workflow) || !Array.isArray(workflow.nodes)) return out;
  for (const issue of issues) {
    const match = /^\/workflows\/(\d+)\/nodes\/(\d+)(?:\/|$)/.exec(issue.path);
    if (!match || Number(match[1]) !== index) continue;
    const node = workflow.nodes[Number(match[2])];
    if (isObject(node) && typeof node.node_id === "string")
      out[node.node_id] = (out[node.node_id] ?? 0) + 1;
  }
  return out;
}
