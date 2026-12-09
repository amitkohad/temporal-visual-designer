import { describe, expect, it } from "vitest";
import { SQL_EXECUTE_ACTIVITY_REF } from "./graph-contract";
import type { ProjectDocument } from "./model";
import {
  defaultSqlExecuteConfig,
  insertSqlExecuteStep,
  parseSqlExecuteConfig,
  setSqlExecuteConfig,
  sqlExecuteConfigProblem,
  sqlExecuteMappingFields,
} from "./sql-execute-edit";
import { rebuildWorkflowFromDocument } from "./workflow-edit";
import type { JsonObject } from "./project-api";

const base: ProjectDocument = {
  nodes: [
    {
      id: "start",
      kind: "start",
      label: "Start",
      description: "",
      x: 100,
      y: 100,
    },
    {
      id: "end",
      kind: "end",
      label: "End",
      description: "",
      x: 300,
      y: 100,
    },
  ],
  edges: [{ id: "start-next", source: "start", target: "end" }],
};

const DIGEST = `sha256:${"c".repeat(64)}`;

const baseWire: JsonObject = {
  schema_version: "0.1",
  workflow_id: "flow",
  input_schema: { type: "object" },
  output_schema: { type: "object" },
  start_definitions: [
    { start_id: "manual", node_id: "start", kind: "manual" },
  ],
  nodes: [
    {
      node_id: "start",
      kind: "start",
      named_ports: { inputs: [], outputs: ["out"] },
      input_mapping: {},
    },
    {
      node_id: "end",
      kind: "end",
      named_ports: { inputs: ["in"], outputs: [] },
      input_mapping: {},
    },
  ],
  edges: [
    {
      source_node_id: "start",
      source_port: "out",
      target_node_id: "end",
      target_port: "in",
    },
  ],
  error_routes: [],
};

describe("sql-execute-edit", () => {
  it("rejects invalid digest, empty statement, and oversized max_rows_affected", () => {
    expect(
      sqlExecuteConfigProblem({
        ...defaultSqlExecuteConfig(),
        connectionId: "hr-db",
        connectionRevision: "v1",
        fixtureDigest: "not-a-digest",
      }),
    ).toMatch(/fixture digest/i);
    expect(
      sqlExecuteConfigProblem({
        ...defaultSqlExecuteConfig(),
        connectionId: "hr-db",
        connectionRevision: "v1",
        fixtureDigest: DIGEST,
        statement: "   ",
      }),
    ).toMatch(/statement/i);
    expect(
      sqlExecuteConfigProblem({
        ...defaultSqlExecuteConfig(),
        connectionId: "hr-db",
        connectionRevision: "v1",
        fixtureDigest: DIGEST,
        maxRowsAffected: 1_000_001,
      }),
    ).toMatch(/max_rows_affected/i);
  });

  it("inserts a SQL Execute step and maps mock fixture fields with optional idempotency", () => {
    const inserted = insertSqlExecuteStep(base, "start");
    expect(inserted.ok).toBe(true);
    if (!inserted.ok) return;
    const node = inserted.document.nodes.find(
      (item) => item.kind === "sql_execute",
    )!;
    expect(node.id).toBe("sql-execute-1");
    expect(node.sqlExecute?.statement).toBe(
      "INSERT INTO example (id) VALUES (:id)",
    );
    expect(node.sqlExecute?.maxRowsAffected).toBe(10_000);

    const configured = setSqlExecuteConfig(inserted.document, node.id, {
      connectionId: "hr-db",
      connectionRevision: "v1",
      fixtureDigest: DIGEST,
      statement: "INSERT INTO employees (id) VALUES (:id)",
      parameters: { id: "42" },
      idempotencyKey: "hire-42",
      maxRowsAffected: 1,
    });
    expect(configured.ok).toBe(true);
    if (!configured.ok) return;
    const mapping = sqlExecuteMappingFields(
      configured.document.nodes.find((item) => item.id === node.id)!
        .sqlExecute!,
    );
    expect(mapping).toMatchObject({
      execution_mode: "mock",
      fixture_digest: DIGEST,
      statement: "INSERT INTO employees (id) VALUES (:id)",
      parameters: { id: "42" },
      idempotency_key: "hire-42",
      max_rows_affected: 1,
    });
    expect(SQL_EXECUTE_ACTIVITY_REF.activity_id).toBe("nexus.sql.execute");
    expect(SQL_EXECUTE_ACTIVITY_REF.artifact_digest).toBe(
      "sha256:6fdc0fb99c8fe605b87e8adb716775d70143f3a35bd5e7363ec12bb12a26b534",
    );

    const wire = rebuildWorkflowFromDocument(
      baseWire,
      configured.document,
    );
    const sqlExecute = (wire.nodes as JsonObject[]).find(
      (item) => item.node_id === "sql-execute-1",
    )!;
    expect(sqlExecute).toMatchObject({
      kind: "activity",
      activity_ref: { ...SQL_EXECUTE_ACTIVITY_REF },
      input_mapping: {
        connection_id: "hr-db",
        connection_revision: "v1",
        execution_mode: "mock",
        fixture_digest: DIGEST,
        statement: "INSERT INTO employees (id) VALUES (:id)",
        parameters: { id: "42" },
        idempotency_key: "hire-42",
        max_rows_affected: 1,
      },
    });
  });

  it("parses wire mapping and omits blank idempotency keys", () => {
    expect(
      parseSqlExecuteConfig({
        connection_id: "hr-db",
        connection_revision: "v1",
        fixture_digest: DIGEST,
        statement: "UPDATE t SET x = 1",
        parameters: [],
        max_rows_affected: 5,
      }),
    ).toMatchObject({
      connectionId: "hr-db",
      idempotencyKey: null,
      maxRowsAffected: 5,
      parameters: [],
    });
    expect(
      sqlExecuteMappingFields({
        ...defaultSqlExecuteConfig(),
        connectionId: "hr-db",
        connectionRevision: "v1",
        fixtureDigest: DIGEST,
        idempotencyKey: null,
      }),
    ).not.toHaveProperty("idempotency_key");
  });
});
