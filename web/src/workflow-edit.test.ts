import { describe, expect, it } from "vitest";
import { editorReducer, type DesignerDocument } from "./model";
import {
  canDeleteStep,
  canInsertAfter,
  canReorderStep,
  defaultWireNode,
  deleteDesignerStep,
  insertDecisionStep,
  rebuildWorkflowFromDocument,
  renameDecisionBranch,
  reorderDesignerStep,
  sameTopology,
  setDecisionRoute,
  insertDelayUntilStep,
  setDelayUntilConfig,
  setWaitSeconds,
} from "./workflow-edit";
import type { JsonObject } from "./project-api";

function linear(): DesignerDocument {
  return {
    nodes: [
      {
        id: "start",
        kind: "start",
        label: "Start",
        description: "",
        x: 400,
        y: 90,
      },
      {
        id: "manager",
        kind: "approval",
        label: "Manager",
        description: "",
        x: 400,
        y: 220,
      },
      {
        id: "hr",
        kind: "approval",
        label: "HR",
        description: "",
        x: 400,
        y: 350,
      },
      {
        id: "end",
        kind: "end",
        label: "End",
        description: "",
        x: 400,
        y: 480,
      },
    ],
    edges: [
      { id: "e0", source: "start", target: "manager" },
      { id: "e1", source: "manager", target: "hr" },
      { id: "e2", source: "hr", target: "end" },
    ],
  };
}

function wire(): JsonObject {
  return {
    schema_version: "0.1",
    workflow_id: "employee-onboarding",
    input_schema: { type: "object" },
    output_schema: {},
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
        node_id: "manager",
        kind: "approval",
        named_ports: { inputs: ["in"], outputs: ["out"] },
        input_mapping: {
          human_task: {
            rule: "any_one",
            user_ids: ["manager-user"],
            group_ids: [],
          },
        },
      },
      {
        node_id: "hr",
        kind: "approval",
        named_ports: { inputs: ["in"], outputs: ["out"] },
        input_mapping: {
          human_task: {
            rule: "any_one",
            user_ids: ["hr-user"],
            group_ids: [],
          },
        },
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
        target_node_id: "manager",
        target_port: "in",
      },
      {
        source_node_id: "manager",
        source_port: "out",
        target_node_id: "hr",
        target_port: "in",
      },
      {
        source_node_id: "hr",
        source_port: "out",
        target_node_id: "end",
        target_port: "in",
      },
    ],
    error_routes: [],
  };
}

describe("workflow edit helpers", () => {
  it("deletes and reorders mid-chain steps without touching start or end", () => {
    const document = linear();
    expect(canDeleteStep(document, "start")).toBe(false);
    expect(canDeleteStep(document, "manager")).toBe(true);
    expect(canReorderStep(document, "hr", "earlier")).toBe(true);
    const deleted = deleteDesignerStep(document, "manager")!;
    expect(deleted.nodes.map((node) => node.id)).toEqual([
      "start",
      "hr",
      "end",
    ]);
    expect(deleted.edges).toEqual([
      { id: "e2", source: "hr", target: "end" },
      { id: "e0", source: "start", target: "hr" },
    ]);
    const reordered = reorderDesignerStep(document, "hr", "earlier")!;
    expect(
      reordered.edges.find((edge) => edge.source === "start")?.target,
    ).toBe("hr");
    expect(reordered.edges.find((edge) => edge.source === "hr")?.target).toBe(
      "manager",
    );
  });

  it("rebuilds executable workflow JSON for inserted wait/approval steps", () => {
    const document = linear();
    expect(canInsertAfter(document, "manager")).toBe(true);
    document.nodes.push({
      id: "timer-1",
      kind: "timer",
      label: "Wait timer",
      description: "Duration not configured",
      x: 520,
      y: 300,
      wait: { seconds: 45 },
    });
    document.edges = [
      { id: "e0", source: "start", target: "manager" },
      { id: "e1", source: "manager", target: "timer-1" },
      { id: "timer-1-next", source: "timer-1", target: "hr" },
      { id: "e2", source: "hr", target: "end" },
    ];
    expect(sameTopology(linear(), document)).toBe(false);
    const rebuilt = rebuildWorkflowFromDocument(wire(), document);
    expect((rebuilt.nodes as JsonObject[]).map((node) => node.node_id)).toEqual(
      ["start", "manager", "hr", "end", "timer-1"],
    );
    const inserted = (rebuilt.nodes as JsonObject[]).find(
      (node) => node.node_id === "timer-1",
    );
    expect(inserted).toMatchObject({
      kind: "wait",
      input_mapping: { seconds: 45 },
    });
    const manager = (rebuilt.nodes as JsonObject[]).find(
      (node) => node.node_id === "manager",
    );
    expect(manager?.input_mapping).toEqual({
      human_task: {
        rule: "any_one",
        user_ids: ["manager-user"],
        group_ids: [],
      },
    });
    expect(defaultWireNode("approval", "approval-1", wire()).kind).toBe(
      "approval",
    );
  });

  it("updates wait seconds on a timer node", () => {
    const document = linear();
    document.nodes.push({
      id: "timer-1",
      kind: "timer",
      label: "Wait timer",
      description: "",
      x: 520,
      y: 300,
      wait: { seconds: 60 },
    });
    expect(setWaitSeconds(document, "timer-1", -1).ok).toBe(false);
    expect(setWaitSeconds(document, "timer-1", 86401).ok).toBe(false);
    const next = setWaitSeconds(document, "timer-1", 15);
    expect(next.ok).toBe(true);
    if (!next.ok) return;
    expect(
      next.document.nodes.find((node) => node.id === "timer-1")?.wait,
    ).toEqual({ seconds: 15 });
  });

  it("inserts delay_until and rebuilds calendar wait mapping", () => {
    const inserted = insertDelayUntilStep(linear(), "manager");
    expect(inserted.ok).toBe(true);
    if (!inserted.ok) return;
    const node = inserted.document.nodes.find(
      (item) => item.kind === "delay_until",
    )!;
    expect(node.id).toBe("delay_until-1");
    expect(node.delayUntil).toEqual({
      until: "2099-01-01T09:00:00",
      timezone: "UTC",
    });
    const configured = setDelayUntilConfig(inserted.document, node.id, {
      until: "2026-12-10T09:30:00",
      timezone: "Asia/Kolkata",
    });
    expect(configured.ok).toBe(true);
    if (!configured.ok) return;
    const rebuilt = rebuildWorkflowFromDocument(wire(), configured.document);
    const mapped = (rebuilt.nodes as JsonObject[]).find(
      (item) => item.node_id === "delay_until-1",
    );
    expect(mapped).toMatchObject({
      kind: "wait",
      input_mapping: {
        until: "2026-12-10T09:30:00",
        timezone: "Asia/Kolkata",
      },
    });
    expect(
      setDelayUntilConfig(inserted.document, node.id, {
        until: "2026-12-10T09:30:00Z",
        timezone: "UTC",
      }).ok,
    ).toBe(false);
  });

  it("rebuilds executable workflow JSON for inserted blob get/put steps", () => {
    const document = linear();
    const digest = `sha256:${"a".repeat(64)}`;
    document.nodes.push(
      {
        id: "blob-get-1",
        kind: "blob_get",
        label: "Blob get",
        description: "",
        x: 520,
        y: 260,
        blobGet: {
          connectionId: "files",
          connectionRevision: "v1",
          fixtureDigest: digest,
          objectKey: "docs/a.txt",
          maxBytes: 1024,
          contentType: null,
        },
        policy: {
          timeoutSeconds: 30,
          maximumAttempts: 1,
          initialIntervalSeconds: 1,
          backoffCoefficient: 2,
          maximumIntervalSeconds: null,
          nonRetryableErrorTypes: [],
        },
      },
      {
        id: "blob-put-1",
        kind: "blob_put",
        label: "Blob put",
        description: "",
        x: 520,
        y: 360,
        blobPut: {
          connectionId: "files",
          connectionRevision: "v1",
          fixtureDigest: digest,
          objectKey: "docs/out.txt",
          maxBytes: 1024,
          contentDigest: digest,
          contentBytes: 12,
          contentType: null,
        },
        policy: {
          timeoutSeconds: 30,
          maximumAttempts: 1,
          initialIntervalSeconds: 1,
          backoffCoefficient: 2,
          maximumIntervalSeconds: null,
          nonRetryableErrorTypes: [],
        },
      },
    );
    document.edges = [
      { id: "e0", source: "start", target: "manager" },
      { id: "e1", source: "manager", target: "blob-get-1" },
      { id: "blob-get-1-next", source: "blob-get-1", target: "blob-put-1" },
      { id: "blob-put-1-next", source: "blob-put-1", target: "hr" },
      { id: "e2", source: "hr", target: "end" },
    ];
    const rebuilt = rebuildWorkflowFromDocument(wire(), document);
    const getNode = (rebuilt.nodes as JsonObject[]).find(
      (node) => node.node_id === "blob-get-1",
    );
    const putNode = (rebuilt.nodes as JsonObject[]).find(
      (node) => node.node_id === "blob-put-1",
    );
    expect(getNode).toMatchObject({
      kind: "activity",
      activity_ref: {
        activity_id: "nexus.blob.get",
        version: "1.0.0",
      },
      input_mapping: {
        execution_mode: "mock",
        object_key: "docs/a.txt",
        fixture_digest: digest,
      },
    });
    expect(putNode).toMatchObject({
      kind: "activity",
      activity_ref: {
        activity_id: "nexus.blob.put",
        version: "1.0.0",
      },
      input_mapping: {
        execution_mode: "mock",
        content_digest: digest,
        content_bytes: 12,
      },
    });
  });

  it("rebuilds executable workflow JSON for inserted set_data Variables steps", () => {
    const document = linear();
    document.nodes.push({
      id: "update-1",
      kind: "update",
      label: "Set variable",
      description: "",
      x: 520,
      y: 300,
      variable: {
        name: "request_status",
        valueType: "string",
        source: { kind: "literal", value: "Rejected" },
      },
    });
    document.edges = [
      { id: "e0", source: "start", target: "manager" },
      { id: "e1", source: "manager", target: "update-1" },
      { id: "update-1-next", source: "update-1", target: "hr" },
      { id: "e2", source: "hr", target: "end" },
    ];
    const rebuilt = rebuildWorkflowFromDocument(wire(), document);
    const inserted = (rebuilt.nodes as JsonObject[]).find(
      (node) => node.node_id === "update-1",
    );
    expect(inserted).toMatchObject({
      kind: "set_data",
      input_mapping: {
        schema_version: "0.1",
        name: "request_status",
        value_type: "string",
        source: { kind: "literal", value: "Rejected" },
      },
    });
    expect(defaultWireNode("set_data", "update-9").kind).toBe("set_data");
  });

  it("inserts a decision with branch labels and approval_outcome route writeback", () => {
    const document = linear();
    const withDecision = insertDecisionStep(document, "manager")!;
    const decision = withDecision.nodes.find(
      (node) => node.kind === "decision",
    )!;
    expect(decision.decisionRoute).toEqual({
      schema_version: "0.1",
      kind: "approval_outcome",
      source_node_id: "manager",
    });
    expect(
      withDecision.edges
        .filter((edge) => edge.source === decision.id)
        .map((edge) => edge.label),
    ).toEqual(["approved", "rejected"]);
    const renamed = renameDecisionBranch(
      withDecision,
      `${decision.id}-approved`,
      "ok",
    )!;
    expect(
      renamed.edges.find((edge) => edge.id === `${decision.id}-approved`)
        ?.label,
    ).toBe("ok");
    const routed = setDecisionRoute(renamed, decision.id, {
      schema_version: "0.1",
      kind: "approval_outcome",
      source_node_id: "hr",
    })!;
    const rebuilt = rebuildWorkflowFromDocument(wire(), routed);
    const wireDecision = (rebuilt.nodes as JsonObject[]).find(
      (node) => node.node_id === decision.id,
    );
    expect(wireDecision).toMatchObject({
      kind: "decision",
      named_ports: { inputs: ["in"], outputs: ["ok", "rejected"] },
      input_mapping: {
        route: {
          schema_version: "0.1",
          kind: "approval_outcome",
          source_node_id: "hr",
        },
      },
    });
  });

  it("replace via editorReducer resets multi-select to the focus node", () => {
    const current = linear();
    const next = insertDecisionStep(current, "manager")!;
    const decision = next.nodes.find((node) => node.kind === "decision")!;
    const state = editorReducer(
      {
        document: current,
        past: [],
        future: [],
        selectedId: "manager",
        selectedIds: ["manager", "start"],
      },
      { type: "replace", document: next, selectedId: decision.id },
    );
    expect(state.selectedId).toBe(decision.id);
    expect(state.selectedIds).toEqual([decision.id]);
    expect(state.past).toHaveLength(1);
  });
});
