import { describe, expect, it } from "vitest";
import workflowFixture from "../../nexusflow/tests/fixtures/mvp_slice/workflow.json";
import projectFixture from "../../nexusflow/tests/fixtures/mvp_slice/project.json";
import invalidExpected from "../../nexusflow/tests/fixtures/mvp_slice/invalid/expected.json";
import badPointer from "../../nexusflow/tests/fixtures/mvp_slice/invalid/bad-input-pointer.json";
import customActivity from "../../nexusflow/tests/fixtures/mvp_slice/invalid/custom-activity.json";
import extraField from "../../nexusflow/tests/fixtures/mvp_slice/invalid/http-extra-field.json";
import inScalar from "../../nexusflow/tests/fixtures/mvp_slice/invalid/in-operator-scalar.json";
import liveMode from "../../nexusflow/tests/fixtures/mvp_slice/invalid/live-http-mode.json";
import missingDefault from "../../nexusflow/tests/fixtures/mvp_slice/invalid/missing-default-branch.json";
import unmanaged from "../../nexusflow/tests/fixtures/mvp_slice/invalid/unmanaged-approval.json";
import unpairedJoin from "../../nexusflow/tests/fixtures/mvp_slice/invalid/unpaired-join.json";
import errorRoutes from "../../nexusflow/tests/fixtures/mvp_slice/invalid/unsupported-error-routes.json";
import loopKind from "../../nexusflow/tests/fixtures/mvp_slice/invalid/unsupported-kind-loop.json";
import api from "../../nexusflow/tests/fixtures/mvp_slice/api_responses.json";
import type { ProjectDocument } from "./model";
import type { JsonObject, ProjectRevision } from "./project-api";
import {
  projectContentForSave,
  projectDocument,
  withExecutableWorkflow,
} from "./project-projection";
import {
  JSON_MAP_ACTIVITY_REF,
  SQL_EXECUTE_ACTIVITY_REF,
  SQL_QUERY_ACTIVITY_REF,
} from "./graph-contract";
import {
  addDecisionRule,
  addParallelBranch,
  insertGraphDecision,
  insertHttpStep,
  insertJsonMapStep,
  insertParallelBlock,
  insertSqlStep,
  parallelRegions,
  removeDecisionRule,
  removeParallelBranch,
  retargetDecisionBranch,
  setApprovalAssignees,
  setApprovalOnReject,
  setDecisionDefaultPort,
  setHttpConfig,
  setJsonMapConfig,
  setSqlConfig,
  updateDecisionRule,
  usesGraphRuntime,
  type GraphEditResult,
} from "./workflow-edit-graph";
import { insertSqlExecuteStep, setSqlExecuteConfig } from "./sql-execute-edit";
import {
  deleteDesignerStep,
  rebuildWorkflowFromDocument,
  reorderDesignerStep,
  sameTopology,
} from "./workflow-edit";
import {
  formatRight,
  issueNodeIds,
  parseRightText,
  runtimeVersionForWorkflow,
} from "./workflow-edit-wire";

const digest = `sha256:${"a".repeat(64)}`;

function revision(content: JsonObject): ProjectRevision {
  return {
    project_id: "mvp-slice",
    revision: 3,
    parent_revision: 2,
    summary: "fixture",
    author_id: "author",
    created_at: "2026-11-10T09:00:00Z",
    content,
  };
}

const goldenContent = projectFixture.content as unknown as JsonObject;
const goldenWorkflow = workflowFixture as unknown as JsonObject;
const golden = revision(goldenContent);

function ok(result: GraphEditResult): ProjectDocument {
  if (!result.ok) throw new Error(result.message);
  return result.document;
}

function linearContent(): JsonObject {
  return {
    schema_version: "0.1",
    workflows: [
      {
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
      },
    ],
  };
}

function wireOf(content: JsonObject, index = 0): JsonObject {
  return (content.workflows as JsonObject[])[index];
}

describe("golden mvp-slice round trip", () => {
  const document = projectDocument(golden, "mvp-slice");

  it("projects every graph.v1 node kind with stable ids, ports and configs", () => {
    expect(document.nodes.map((node) => [node.id, node.kind])).toEqual([
      ["start", "start"],
      ["fetch", "http"],
      ["route", "decision"],
      ["fork", "parallel"],
      ["approve", "approval"],
      ["audit", "http"],
      ["join", "join"],
      ["done", "end"],
      ["stopped", "end"],
    ]);
    const route = document.nodes.find((node) => node.id === "route")!;
    expect(route.decisionConfig?.defaultPort).toBe("auto");
    expect(route.decisionConfig?.rules.map((rule) => rule.port)).toEqual([
      "hold",
      "review",
    ]);
    expect(document.nodes.find((node) => node.id === "audit")?.http).toEqual({
      connectionId: "audit-api",
      connectionRevision: "v1",
      fixtureDigest: expect.stringMatching(/^sha256:[0-9a-f]{64}$/),
      method: "POST",
      path: "/audits",
      jsonBody: { event: "slice-review" },
    });
    expect(document.nodes.find((node) => node.id === "approve")?.onReject).toBe(
      "fail",
    );
    expect(
      document.edges
        .filter((edge) => edge.target === "join")
        .map((edge) => edge.targetPort)
        .sort(),
    ).toEqual(["branch_1", "branch_2"]);
    expect(
      document.edges
        .filter((edge) => edge.source === "fork")
        .map((edge) => edge.label),
    ).toEqual(["branch_1", "branch_2"]);
    expect(usesGraphRuntime(document)).toBe(true);
  });

  it("rebuilds the golden workflow unchanged from the document", () => {
    expect(rebuildWorkflowFromDocument(goldenWorkflow, document)).toEqual(
      goldenWorkflow,
    );
  });

  it("keeps node ids, mappings and layout across a layout and executable save", () => {
    const moved: ProjectDocument = {
      ...document,
      nodes: document.nodes.map((node) =>
        node.id === "fetch"
          ? { ...node, x: 300, y: 222, label: "Fetch" }
          : node,
      ),
    };
    const saved = projectContentForSave(golden, "mvp-slice", moved, document);
    expect(saved.executable).toBe(false);
    expect(wireOf(saved.content)).toEqual(goldenWorkflow);
    const reopened = projectDocument(
      { ...golden, content: saved.content },
      "mvp-slice",
    );
    expect(reopened.nodes.find((node) => node.id === "fetch")).toMatchObject({
      x: 300,
      y: 222,
      label: "Fetch",
    });

    const executable = withExecutableWorkflow(golden, "mvp-slice", moved);
    expect(wireOf(executable)).toEqual(goldenWorkflow);
    const again = projectDocument(
      { ...golden, content: executable },
      "mvp-slice",
    );
    expect(again.nodes.map((node) => node.id)).toEqual(
      document.nodes.map((node) => node.id),
    );
    expect(again.nodes.find((node) => node.id === "fetch")?.x).toBe(300);
  });

  it("derives runtime versions from wire workflows", () => {
    expect(runtimeVersionForWorkflow(goldenWorkflow)).toBe("graph.v1");
    expect(runtimeVersionForWorkflow(wireOf(linearContent()))).toBe("proof.v1");
    expect(runtimeVersionForWorkflow(null)).toBe("proof.v1");
  });
});

describe("invalid fixtures open so backend validation can flag them", () => {
  const open = (fixture: { content: unknown }) =>
    projectDocument(revision(fixture.content as JsonObject), "mvp-slice");

  it("opens authoring problems that are the backend's to report", () => {
    for (const fixture of [
      badPointer,
      extraField,
      inScalar,
      liveMode,
      missingDefault,
      unmanaged,
      unpairedJoin,
    ])
      expect(() => open(fixture)).not.toThrow();
    expect(Object.keys(invalidExpected)).toContain("http-extra-field");
  });

  it("fails closed on content the Designer cannot represent", () => {
    for (const fixture of [customActivity, errorRoutes, loopKind])
      expect(() => open(fixture)).toThrow();
  });

  it("preserves unknown HTTP input keys when the step is edited", () => {
    const document = open(extraField);
    const fetchNode = document.nodes.find((node) => node.id === "fetch")!;
    const edited = ok(
      setHttpConfig(document, "fetch", { ...fetchNode.http!, path: "/other" }),
    );
    const rebuilt = rebuildWorkflowFromDocument(
      wireOf(extraField.content as unknown as JsonObject),
      edited,
    );
    const fetchWire = (rebuilt.nodes as JsonObject[]).find(
      (node) => node.node_id === "fetch",
    )!;
    expect(fetchWire.input_mapping).toMatchObject({
      path: "/other",
      headers: expect.anything(),
    });
  });

  it("maps located validation issues to nodes", () => {
    const issues = api.validation.invalid["bad-input-pointer"];
    expect(issueNodeIds(goldenContent, "mvp-slice", issues)).toEqual({
      route: 1,
    });
    expect(issueNodeIds(goldenContent, "other", issues)).toEqual({});
  });
});

describe("authoring operations on a linear workflow", () => {
  const base = projectDocument(revision(linearContent()), "flow");
  const baseWire = wireOf(linearContent());

  it("inserts an HTTP step with defaults and writes an HTTP activity node", () => {
    const inserted = ok(insertHttpStep(base, "start"));
    const node = inserted.nodes.find((item) => item.kind === "http")!;
    expect(node.id).toBe("http-1");
    expect(node.http?.method).toBe("GET");
    const configured = ok(
      setHttpConfig(inserted, node.id, {
        connectionId: "hr-api",
        connectionRevision: "v1",
        fixtureDigest: digest,
        method: "POST",
        path: "/audits",
        jsonBody: { event: "x" },
      }),
    );
    const wire = rebuildWorkflowFromDocument(baseWire, configured);
    const http = (wire.nodes as JsonObject[]).find(
      (item) => item.node_id === "http-1",
    )!;
    expect(http).toMatchObject({
      kind: "activity",
      activity_ref: { activity_id: "nexus.http.json", version: "1.0.0" },
      policy: { timeout_seconds: 30, maximum_attempts: 1 },
      named_ports: { inputs: ["in"], outputs: ["out"] },
      input_mapping: {
        connection_id: "hr-api",
        connection_revision: "v1",
        execution_mode: "mock",
        fixture_digest: digest,
        method: "POST",
        path: "/audits",
        json_body: { event: "x" },
      },
    });
    expect(http).toMatchObject({ maximum_iterations: null });
    expect(wire.edges).toHaveLength(2);
    expect(usesGraphRuntime(configured)).toBe(false);
    expect(runtimeVersionForWorkflow(wire)).toBe("proof.v1");
  });

  it("inserts a SQL Query step with forced mock mapping (proof.v1)", () => {
    const inserted = ok(insertSqlStep(base, "start"));
    const node = inserted.nodes.find((item) => item.kind === "sql")!;
    expect(node.id).toBe("sql-1");
    expect(node.sql?.maxRows).toBe(100);
    expect(node.sql?.maxCellChars).toBe(256);
    const configured = ok(
      setSqlConfig(inserted, node.id, {
        connectionId: "hr-db",
        connectionRevision: "v1",
        fixtureDigest: digest,
        statement: "SELECT id FROM employees WHERE dept = :dept",
        parameters: { dept: "engineering" },
        maxRows: 50,
        maxCellChars: 128,
      }),
    );
    const wire = rebuildWorkflowFromDocument(baseWire, configured);
    const sql = (wire.nodes as JsonObject[]).find(
      (item) => item.node_id === "sql-1",
    )!;
    expect(sql).toMatchObject({
      kind: "activity",
      activity_ref: { ...SQL_QUERY_ACTIVITY_REF },
      input_mapping: {
        connection_id: "hr-db",
        connection_revision: "v1",
        execution_mode: "mock",
        fixture_digest: digest,
        statement: "SELECT id FROM employees WHERE dept = :dept",
        parameters: { dept: "engineering" },
        max_rows: 50,
        max_cell_chars: 128,
      },
    });
    expect(usesGraphRuntime(configured)).toBe(false);
    expect(runtimeVersionForWorkflow(wire)).toBe("proof.v1");
  });

  it("inserts a SQL Execute step with forced mock mapping (proof.v1)", () => {
    const inserted = insertSqlExecuteStep(base, "start");
    expect(inserted.ok).toBe(true);
    if (!inserted.ok) throw new Error(inserted.message);
    const node = inserted.document.nodes.find(
      (item) => item.kind === "sql_execute",
    )!;
    expect(node.id).toBe("sql-execute-1");
    expect(node.sqlExecute?.maxRowsAffected).toBe(10_000);
    const configured = setSqlExecuteConfig(inserted.document, node.id, {
      connectionId: "hr-db",
      connectionRevision: "v1",
      fixtureDigest: digest,
      statement: "INSERT INTO employees (id) VALUES (:id)",
      parameters: { id: "42" },
      idempotencyKey: "hire-42",
      maxRowsAffected: 1,
    });
    expect(configured.ok).toBe(true);
    if (!configured.ok) throw new Error(configured.message);
    const wire = rebuildWorkflowFromDocument(baseWire, configured.document);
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
        fixture_digest: digest,
        statement: "INSERT INTO employees (id) VALUES (:id)",
        parameters: { id: "42" },
        idempotency_key: "hire-42",
        max_rows_affected: 1,
      },
    });
    expect(usesGraphRuntime(configured.document)).toBe(false);
    expect(runtimeVersionForWorkflow(wire)).toBe("proof.v1");
  });

  it("inserts a JSON map step with forced mock mapping (proof.v1)", () => {
    const inserted = ok(insertJsonMapStep(base, "start"));
    const node = inserted.nodes.find((item) => item.kind === "json_map")!;
    expect(node.id).toBe("json_map-1");
    expect(node.jsonMap?.mappings).toHaveLength(2);
    const configured = ok(
      setJsonMapConfig(inserted, node.id, {
        fixtureDigest: digest,
        source: { user: { email: "a@example.test", name: "Ada" } },
        mappings: [
          { sourcePath: "/user/email", targetPath: "/email" },
          { sourcePath: "/user/name", targetPath: "/full_name" },
        ],
      }),
    );
    const wire = rebuildWorkflowFromDocument(baseWire, configured);
    const mapped = (wire.nodes as JsonObject[]).find(
      (item) => item.node_id === "json_map-1",
    )!;
    expect(mapped).toMatchObject({
      kind: "activity",
      activity_ref: { ...JSON_MAP_ACTIVITY_REF },
      input_mapping: {
        execution_mode: "mock",
        fixture_digest: digest,
        source: { user: { email: "a@example.test", name: "Ada" } },
        mappings: [
          { source_path: "/user/email", target_path: "/email" },
          { source_path: "/user/name", target_path: "/full_name" },
        ],
      },
    });
    expect(usesGraphRuntime(configured)).toBe(false);
    expect(runtimeVersionForWorkflow(wire)).toBe("proof.v1");
  });

  it("writes the API's explicit null defaults on new graph nodes so saves round-trip", () => {
    const withDecision = ok(
      insertGraphDecision(ok(insertHttpStep(base, "start")), "http-1"),
    );
    const wire = rebuildWorkflowFromDocument(baseWire, withDecision);
    const decision = (wire.nodes as JsonObject[]).find(
      (item) => item.kind === "decision",
    )!;
    expect(decision).toMatchObject({
      activity_ref: null,
      maximum_iterations: null,
      policy: null,
    });
  });

  it("rejects invalid HTTP configuration with an actionable message", () => {
    const inserted = ok(insertHttpStep(base, "start"));
    const config = inserted.nodes.find((item) => item.kind === "http")!.http!;
    const result = setHttpConfig(inserted, "http-1", config);
    expect(result).toEqual({
      ok: false,
      message: expect.stringContaining("connection"),
    });
    const good = {
      ...config,
      connectionId: "hr-api",
      connectionRevision: "v1",
      fixtureDigest: digest,
    };
    for (const patch of [
      { path: "no-slash" },
      { path: "//double" },
      { path: "/a b" },
      { fixtureDigest: "sha256:abc" },
      { method: "GET" as const, jsonBody: { a: 1 } },
    ])
      expect(setHttpConfig(inserted, "http-1", { ...good, ...patch }).ok).toBe(
        false,
      );
    expect(
      setHttpConfig(inserted, "http-1", {
        ...good,
        method: "POST",
        jsonBody: { a: 1 },
      }).ok,
    ).toBe(true);
  });

  it("inserts a rule decision with a mandatory default branch", () => {
    const withHttp = ok(insertHttpStep(base, "start"));
    const decision = ok(insertGraphDecision(withHttp, "http-1"));
    const node = decision.nodes.find((item) => item.kind === "decision")!;
    expect(node.decisionConfig).toEqual({
      rules: [
        {
          port: "match",
          left: { kind: "status_code", nodeId: "http-1" },
          op: "eq",
          right: 200,
        },
      ],
      defaultPort: "default",
    });
    const wire = rebuildWorkflowFromDocument(baseWire, decision);
    const decisionWire = (wire.nodes as JsonObject[]).find(
      (item) => item.node_id === node.id,
    )!;
    expect(decisionWire.named_ports).toEqual({
      inputs: ["in"],
      outputs: ["match", "default"],
    });
    expect(decisionWire.input_mapping).toEqual({
      rules: [
        {
          port: "match",
          when: {
            left: { kind: "status_code", node_id: "http-1" },
            op: "eq",
            right: 200,
          },
        },
      ],
      default_port: "default",
    });
    const targets = (wire.edges as JsonObject[])
      .filter((edge) => edge.source_node_id === node.id)
      .map((edge) => [edge.source_port, edge.target_node_id]);
    expect(targets).toEqual([
      ["match", "end"],
      ["default", "end"],
    ]);
  });

  it("edits, adds, renames and removes rules while the default stays required", () => {
    let document = ok(insertGraphDecision(base, "start"));
    const id = document.nodes.find((n) => n.kind === "decision")!.id;
    expect(
      document.nodes.find((n) => n.id === id)?.decisionConfig,
    ).toMatchObject({
      rules: [{ left: { kind: "input", pointer: "/value" } }],
    });
    document = ok(
      updateDecisionRule(document, id, 0, {
        left: { kind: "input", pointer: "/amount" },
        op: "gte",
        right: 1000,
      }),
    );
    expect(
      updateDecisionRule(document, id, 0, { op: "gte", right: "lots" }),
    ).toEqual({ ok: false, message: expect.stringContaining("number") });
    expect(
      updateDecisionRule(document, id, 0, {
        left: { kind: "input", pointer: "amount" },
      }).ok,
    ).toBe(false);
    document = ok(addDecisionRule(document, id));
    expect(
      document.nodes.find((n) => n.id === id)?.decisionConfig?.rules,
    ).toHaveLength(2);
    expect(updateDecisionRule(document, id, 1, { port: "match" }).ok).toBe(
      false,
    );
    expect(updateDecisionRule(document, id, 1, { port: "default" }).ok).toBe(
      false,
    );
    document = ok(updateDecisionRule(document, id, 1, { port: "review" }));
    expect(
      document.edges.filter((e) => e.source === id).map((e) => e.label),
    ).toEqual(["match", "default", "review"]);
    document = ok(updateDecisionRule(document, id, 1, { op: "in" }));
    expect(
      document.nodes.find((n) => n.id === id)?.decisionConfig?.rules[1].right,
    ).toEqual([1000]);
    expect(setDecisionDefaultPort(document, id, "").ok).toBe(false);
    expect(setDecisionDefaultPort(document, id, "review").ok).toBe(false);
    document = ok(setDecisionDefaultPort(document, id, "otherwise"));
    expect(
      document.edges.filter((e) => e.source === id).map((e) => e.label),
    ).toEqual(["match", "otherwise", "review"]);
    const wire = rebuildWorkflowFromDocument(baseWire, document);
    const decision = (wire.nodes as JsonObject[]).find(
      (n) => n.node_id === id,
    )!;
    expect(decision.named_ports).toEqual({
      inputs: ["in"],
      outputs: ["match", "review", "otherwise"],
    });
    document = ok(removeDecisionRule(document, id, 1));
    expect(
      document.nodes.find((n) => n.id === id)?.decisionConfig?.rules,
    ).toHaveLength(1);
    expect(removeDecisionRule(document, id, 0).ok).toBe(false);
  });

  it("limits rules to eight and keeps retargeting reachable", () => {
    let document = ok(insertGraphDecision(base, "start"));
    const id = document.nodes.find((n) => n.kind === "decision")!.id;
    for (let index = 1; index < 8; index += 1)
      document = ok(addDecisionRule(document, id));
    expect(addDecisionRule(document, id).ok).toBe(false);

    const withStep = ok(
      insertHttpStep(ok(insertGraphDecision(base, "start")), "start"),
    );
    expect(withStep.nodes.length).toBeGreaterThan(3);
    const decision = withStep.nodes.find((n) => n.kind === "decision")!;
    const target = retargetDecisionBranch(
      withStep,
      decision.id,
      "default",
      "start",
    );
    expect(target.ok).toBe(false);
  });

  it("sets managed-task assignees on a parallel branch approval", () => {
    const document = ok(insertParallelBlock(base, "start"));
    const approval = document.nodes.find((node) => node.kind === "approval")!;
    const assigned = ok(
      setApprovalAssignees(document, approval.id, [
        "22222222-2222-4222-8222-222222222222",
      ]),
    );
    expect(
      assigned.nodes.find((node) => node.id === approval.id)?.assigneeUserIds,
    ).toEqual(["22222222-2222-4222-8222-222222222222"]);
    const wire = rebuildWorkflowFromDocument(baseWire, assigned);
    const byId = new Map(
      (wire.nodes as JsonObject[]).map((n) => [n.node_id as string, n]),
    );
    expect(byId.get(approval.id)?.input_mapping).toMatchObject({
      human_task: {
        user_ids: ["22222222-2222-4222-8222-222222222222"],
      },
      on_reject: "fail",
    });
    expect(setApprovalAssignees(document, approval.id, []).ok).toBe(false);
    expect(setApprovalAssignees(document, approval.id, ["bad id"]).ok).toBe(
      false,
    );
  });

  it("inserts a parallel block and writes a paired fork and join", () => {
    const document = ok(insertParallelBlock(base, "start"));
    expect(document.nodes.map((n) => n.kind)).toEqual([
      "start",
      "end",
      "parallel",
      "join",
      "approval",
      "http",
    ]);
    const [region] = parallelRegions(document);
    expect(region.joinId).toBe("join-1");
    expect(region.branches.map((b) => [b.port, b.nodeIds])).toEqual([
      ["branch_1", ["approval-1"]],
      ["branch_2", ["http-1"]],
    ]);
    const wire = rebuildWorkflowFromDocument(baseWire, document);
    const byId = new Map(
      (wire.nodes as JsonObject[]).map((n) => [n.node_id as string, n]),
    );
    expect(byId.get("parallel-1")?.named_ports).toEqual({
      inputs: ["in"],
      outputs: ["branch_1", "branch_2"],
    });
    expect(byId.get("join-1")?.named_ports).toEqual({
      inputs: ["branch_1", "branch_2"],
      outputs: ["out"],
    });
    expect(
      (wire.edges as JsonObject[]).find(
        (e) => e.source_node_id === "http-1" && e.target_node_id === "join-1",
      ),
    ).toMatchObject({ source_port: "out", target_port: "branch_2" });
    expect(byId.get("approval-1")?.input_mapping).toMatchObject({
      on_reject: "fail",
    });
    const reprojected = projectDocument(
      revision(
        withExecutableWorkflow(revision(linearContent()), "flow", document),
      ),
      "flow",
    );
    expect(reprojected.nodes.map((n) => n.id)).toEqual(
      document.nodes.map((n) => n.id),
    );
  });

  it("declares every connection an HTTP step names in the saved project", () => {
    const configured = ok(
      setHttpConfig(ok(insertHttpStep(base, "start")), "http-1", {
        connectionId: "hr-api",
        connectionRevision: "v1",
        fixtureDigest: digest,
        method: "GET",
        path: "/employees/status",
        jsonBody: null,
      }),
    );
    const saved = withExecutableWorkflow(
      revision(linearContent()),
      "flow",
      configured,
    );
    expect(saved.connections).toEqual([
      {
        connection_id: "hr-api",
        connector_type: "http",
        configuration_schema: { type: "object" },
      },
    ]);
    const again = withExecutableWorkflow(
      revision(saved),
      "flow",
      projectDocument(revision(saved), "flow"),
    );
    expect(again.connections).toEqual(saved.connections);
  });

  it("blocks nested decisions and forks, and manages branches within 2 to 8", () => {
    let document = ok(insertParallelBlock(base, "start"));
    expect(insertGraphDecision(document, "approval-1").ok).toBe(false);
    expect(insertParallelBlock(document, "http-1").ok).toBe(false);
    expect(deleteDesignerStep(document, "approval-1")).toBeNull();
    expect(removeParallelBranch(document, "parallel-1", "branch_1").ok).toBe(
      false,
    );
    document = ok(addParallelBranch(document, "parallel-1"));
    document = ok(addParallelBranch(document, "parallel-1"));
    expect(parallelRegions(document)[0].branches).toHaveLength(4);
    document = ok(removeParallelBranch(document, "parallel-1", "branch_2"));
    const region = parallelRegions(document)[0];
    expect(region.branches.map((b) => b.port)).toEqual([
      "branch_1",
      "branch_2",
      "branch_3",
    ]);
    const wire = rebuildWorkflowFromDocument(baseWire, document);
    const join = (wire.nodes as JsonObject[]).find(
      (n) => n.node_id === "join-1",
    )!;
    expect(join.named_ports).toEqual({
      inputs: ["branch_1", "branch_2", "branch_3"],
      outputs: ["out"],
    });
    let full = ok(insertParallelBlock(base, "start"));
    for (let index = 2; index < 8; index += 1)
      full = ok(addParallelBranch(full, "parallel-1"));
    expect(addParallelBranch(full, "parallel-1").ok).toBe(false);
  });

  it("keeps join target ports through insert, delete and reorder inside a branch", () => {
    let document = ok(insertParallelBlock(base, "start"));
    document = ok(insertHttpStep(document, "http-1"));
    const joinEdges = () =>
      document.edges
        .filter((e) => e.target === "join-1")
        .map((e) => [e.source, e.targetPort])
        .sort();
    expect(joinEdges()).toEqual([
      ["approval-1", "branch_1"],
      ["http-2", "branch_2"],
    ]);
    const swapped = reorderDesignerStep(document, "http-1", "later")!;
    expect(
      swapped.edges
        .filter((e) => e.target === "join-1")
        .map((e) => [e.source, e.targetPort])
        .sort(),
    ).toEqual([
      ["approval-1", "branch_1"],
      ["http-1", "branch_2"],
    ]);
    document = deleteDesignerStep(document, "http-2")!;
    expect(joinEdges()).toEqual([
      ["approval-1", "branch_1"],
      ["http-1", "branch_2"],
    ]);
    expect(() => rebuildWorkflowFromDocument(baseWire, document)).not.toThrow();
  });

  it("sets approval rejection handling and treats it as an executable change", () => {
    const document = ok(insertParallelBlock(base, "start"));
    const next = ok(setApprovalOnReject(document, "approval-1", "continue"));
    expect(sameTopology(document, next)).toBe(false);
    const wire = rebuildWorkflowFromDocument(baseWire, next);
    expect(
      (wire.nodes as JsonObject[]).find((n) => n.node_id === "approval-1")
        ?.input_mapping,
    ).toMatchObject({ on_reject: "continue" });
    expect(setApprovalOnReject(document, "http-1", "fail").ok).toBe(false);
  });
});

describe("rule literals", () => {
  it("round-trips typed literals through text", () => {
    expect(parseRightText("eq", "200")).toBe(200);
    expect(parseRightText("eq", "true")).toBe(true);
    expect(parseRightText("eq", "yes")).toBe("yes");
    expect(parseRightText("eq", '"200"')).toBe("200");
    expect(parseRightText("in", "a, 2, false")).toEqual(["a", 2, false]);
    for (const value of ["200", 200, true, "yes", 'say "hi"']) {
      expect(parseRightText("eq", formatRight(value))).toBe(value);
    }
  });
});
