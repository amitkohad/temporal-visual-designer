/**
 * SQL Execute Designer authoring (ADR 0077).
 * Visual kind sql_execute serializes to wire kind activity with the frozen
 * SQL_EXECUTE_ACTIVITY_REF pin. proof.v1 only — ADR 0073 keeps graph.v1 HTTP-mock-only.
 */

import { SQL_EXECUTE_ACTIVITY_REF } from "./graph-contract";
import type {
  DesignerEdge,
  ProjectDocument,
  ProjectNode,
  SqlExecuteNodeConfig,
} from "./model";
import {
  isIdentifier,
  isObject,
  type JsonObject,
  type JsonValue,
} from "./project-api";
import { canInsertAfter } from "./workflow-edit";
import { FIXTURE_DIGEST } from "./workflow-edit-wire";

export type SqlExecuteEditResult =
  | { ok: true; document: ProjectDocument; selectedId: string }
  | { ok: false; message: string };

const NODE_LIMIT = 50;
const DEFAULT_STATEMENT = "INSERT INTO example (id) VALUES (:id)";
const DEFAULT_MAX_ROWS_AFFECTED = 10_000;
const HARD_MAX_ROWS_AFFECTED = 1_000_000;
const clamp = (value: number, minimum: number, maximum: number): number =>
  Math.max(minimum, Math.min(maximum, value));

export function defaultSqlExecuteConfig(): SqlExecuteNodeConfig {
  return {
    connectionId: "",
    connectionRevision: "",
    fixtureDigest: "",
    statement: DEFAULT_STATEMENT,
    parameters: {},
    idempotencyKey: null,
    maxRowsAffected: DEFAULT_MAX_ROWS_AFFECTED,
  };
}

export function isSqlExecuteActivityRef(value: unknown): boolean {
  return (
    isObject(value) &&
    value.activity_id === SQL_EXECUTE_ACTIVITY_REF.activity_id &&
    value.version === SQL_EXECUTE_ACTIVITY_REF.version &&
    value.artifact_digest === SQL_EXECUTE_ACTIVITY_REF.artifact_digest
  );
}

export function sqlExecuteConfigProblem(
  config: SqlExecuteNodeConfig,
): string | null {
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
    return "Enter a parameterized write or DDL-safe SQL statement.";
  if (
    config.parameters !== null &&
    !(isObject(config.parameters) || Array.isArray(config.parameters))
  )
    return "Parameters must be a JSON object or array.";
  if (
    config.idempotencyKey !== null &&
    config.idempotencyKey !== "" &&
    !isIdentifier(config.idempotencyKey)
  )
    return "Idempotency key must be empty or a nonblank identifier.";
  if (
    !Number.isInteger(config.maxRowsAffected) ||
    config.maxRowsAffected < 0 ||
    config.maxRowsAffected > HARD_MAX_ROWS_AFFECTED
  )
    return "max_rows_affected must be an integer from 0 to 1000000.";
  return null;
}

export function parseSqlExecuteConfig(mapping: unknown): SqlExecuteNodeConfig {
  const value = isObject(mapping) ? mapping : {};
  const parameters =
    Array.isArray(value.parameters) || isObject(value.parameters)
      ? (value.parameters as Record<string, unknown> | unknown[])
      : {};
  const idempotencyKey =
    typeof value.idempotency_key === "string" && value.idempotency_key !== ""
      ? value.idempotency_key
      : null;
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
      typeof value.statement === "string" ? value.statement : DEFAULT_STATEMENT,
    parameters,
    idempotencyKey,
    maxRowsAffected:
      typeof value.max_rows_affected === "number" &&
      Number.isInteger(value.max_rows_affected)
        ? value.max_rows_affected
        : DEFAULT_MAX_ROWS_AFFECTED,
  };
}

export function sqlExecuteMappingFields(
  config: SqlExecuteNodeConfig,
): JsonObject {
  const fields: JsonObject = {
    connection_id: config.connectionId,
    connection_revision: config.connectionRevision,
    execution_mode: "mock",
    fixture_digest: config.fixtureDigest,
    statement: config.statement,
    parameters: (config.parameters ?? {}) as JsonValue,
    max_rows_affected: config.maxRowsAffected,
  };
  if (config.idempotencyKey)
    fields.idempotency_key = config.idempotencyKey;
  return fields;
}

function allocateSqlExecuteId(document: ProjectDocument): string {
  let sequence = 1;
  while (
    document.nodes.some((node) => node.id === `sql-execute-${sequence}`) ||
    document.edges.some(
      (edge) =>
        edge.id === `sql-execute-${sequence}-next` ||
        edge.id.startsWith(`sql-execute-${sequence}-`),
    )
  )
    sequence += 1;
  return `sql-execute-${sequence}`;
}

export function insertSqlExecuteStep(
  document: ProjectDocument,
  afterId: string,
): SqlExecuteEditResult {
  if (document.nodes.length >= NODE_LIMIT)
    return { ok: false, message: "Workflows are limited to 50 steps." };
  if (!canInsertAfter(document, afterId)) {
    return {
      ok: false,
      message:
        "Select a step with exactly one outgoing path to insert a SQL Execute step after it.",
    };
  }
  const source = document.nodes.find((node) => node.id === afterId)!;
  const outgoing = document.edges.find((edge) => edge.source === afterId)!;
  const id = allocateSqlExecuteId(document);
  const node: ProjectNode = {
    id,
    kind: "sql_execute",
    label: "SQL Execute",
    description: "Mock fixture not selected",
    x: clamp(source.x + 120, 80, 1090),
    y: clamp(source.y + 96, 40, 740),
    sqlExecute: defaultSqlExecuteConfig(),
  };
  const { targetPort, ...retargeted } = outgoing;
  const nextEdge: DesignerEdge = {
    id: `${id}-next`,
    source: id,
    target: outgoing.target,
    ...(targetPort ? { targetPort } : {}),
  };
  return {
    ok: true,
    selectedId: id,
    document: {
      nodes: [...document.nodes, node],
      edges: [
        ...document.edges.map((edge) =>
          edge.id === outgoing.id ? { ...retargeted, target: id } : edge,
        ),
        nextEdge,
      ],
    },
  };
}

export function setSqlExecuteConfig(
  document: ProjectDocument,
  nodeId: string,
  config: SqlExecuteNodeConfig,
): SqlExecuteEditResult {
  const problem = sqlExecuteConfigProblem(config);
  if (problem) return { ok: false, message: problem };
  const node = document.nodes.find((item) => item.id === nodeId);
  if (!node || node.kind !== "sql_execute")
    return { ok: false, message: "Select a SQL Execute step." };
  return {
    ok: true,
    selectedId: nodeId,
    document: {
      nodes: document.nodes.map((item) =>
        item.id === nodeId
          ? {
              ...item,
              sqlExecute: { ...config },
              description: `${config.connectionId}/${config.connectionRevision}`,
            }
          : item,
      ),
      edges: document.edges,
    },
  };
}
