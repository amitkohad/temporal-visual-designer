import { describe, expect, it } from "vitest";
import {
  GRAPH_DEBUG_EVENT_KINDS,
  GRAPH_ISSUE_CODES,
  GRAPH_NODE_KINDS,
  GRAPH_REJECTED_KINDS,
  HTTP_JSON_ACTIVITY_REF,
  commandNodeId,
  isExecutionProgress,
  isGraphDebugFrontier,
  progressPath,
  routeInspectionPath,
  serializedFrontier,
} from "./graph-contract";
import project from "../../nexusflow/tests/fixtures/mvp_slice/project.json";
import plan from "../../nexusflow/tests/fixtures/mvp_slice/expected_plan.json";
import trace from "../../nexusflow/tests/fixtures/mvp_slice/expected_trace.json";
import debugEvents from "../../nexusflow/tests/fixtures/mvp_slice/expected_debug_events.json";
import api from "../../nexusflow/tests/fixtures/mvp_slice/api_responses.json";
import invalidExpected from "../../nexusflow/tests/fixtures/mvp_slice/invalid/expected.json";

type Json = Record<string, unknown>;
const workflow = (project as unknown as { content: { workflows: Json[] } })
  .content.workflows[0] as { nodes: Json[]; workflow_id: string };
const progress = api.progress as unknown as Record<string, unknown>;
const scenarios = (trace as unknown as { scenarios: Json[] }).scenarios;

describe("golden mvp-slice fixtures", () => {
  it("uses only graph.v1 node kinds and the pinned HTTP identity", () => {
    const kinds = new Set(workflow.nodes.map((node) => node.kind as string));
    expect([...kinds].sort()).toEqual([...GRAPH_NODE_KINDS].sort());
    for (const kind of GRAPH_REJECTED_KINDS)
      expect(kinds.has(kind)).toBe(false);
    const activities = workflow.nodes.filter(
      (node) => node.kind === "activity",
    );
    expect(activities).toHaveLength(2);
    for (const node of activities)
      expect(node.activity_ref).toEqual(HTTP_JSON_ACTIVITY_REF);
  });

  it("plans steps in node-id order with a paired fork and join", () => {
    const steps = (plan as unknown as { steps: Json[] }).steps;
    const ids = steps.map((step) => step.node_id as string);
    expect(ids).toEqual([...ids].sort());
    expect(plan.runtime_version).toBe("graph.v1");
    expect(plan.binding.runtime_version).toBe("graph.v1");
    const fork = steps.find((step) => step.kind === "parallel") as Json;
    const join = steps.find((step) => step.kind === "join") as Json;
    expect((join.join as Json).fork_node_id).toBe(fork.node_id);
  });

  it("describes every invalid variant with a closed code and a located path", () => {
    const entries = Object.entries(
      invalidExpected as unknown as Record<
        string,
        { description: string; issues: { path: string; code: string }[] }
      >,
    );
    expect(entries.length).toBeGreaterThanOrEqual(10);
    for (const [, entry] of entries) {
      expect(entry.description).not.toBe("");
      for (const issue of entry.issues) {
        expect(GRAPH_ISSUE_CODES as readonly string[]).toContain(issue.code);
        expect(issue.path).toMatch(/^\/workflows\/0\//);
      }
    }
    const served = api.validation.invalid as unknown as Record<
      string,
      { path: string; code: string; message: string }[]
    >;
    expect(Object.keys(served).sort()).toEqual(
      entries.map(([name]) => name).sort(),
    );
  });

  it("serves payload-free progress for every run state sample", () => {
    for (const sample of Object.values(progress))
      expect(isExecutionProgress(sample)).toBe(true);
    for (const scenario of scenarios)
      expect(isExecutionProgress(scenario.final_progress)).toBe(true);
    const broken = JSON.parse(JSON.stringify(progress.completed));
    broken.nodes[0].payload = { amount: 1 };
    expect(isExecutionProgress(broken)).toBe(false);
    const reordered = JSON.parse(JSON.stringify(progress.completed));
    reordered.nodes.reverse();
    expect(isExecutionProgress(reordered)).toBe(false);
  });

  it("folds each scenario trace to its final progress", () => {
    for (const scenario of scenarios) {
      const states = new Map<string, string>();
      for (const entry of scenario.entries as Json[])
        if (entry.kind === "state")
          states.set(entry.node_id as string, entry.state as string);
      const final = scenario.final_progress as {
        nodes: { node_id: string; state: string }[];
      };
      for (const node of final.nodes)
        expect(states.get(node.node_id) ?? "pending").toBe(node.state);
    }
  });

  it("keeps debug events in sequence with the added kinds and frontier checks", () => {
    const events = (debugEvents as unknown as { events: Json[] }).events;
    expect(events.map((event) => event.sequence)).toEqual(
      events.map((_, index) => index + 1),
    );
    for (const event of events)
      expect(GRAPH_DEBUG_EVENT_KINDS as readonly string[]).toContain(
        event.kind,
      );
    for (const frontier of Object.values(
      (debugEvents as unknown as { frontier_at_pause: Record<string, unknown> })
        .frontier_at_pause,
    ))
      expect(isGraphDebugFrontier(frontier)).toBe(true);
    expect(isGraphDebugFrontier(api.debug_status.frontier)).toBe(true);
    expect(
      isGraphDebugFrontier({
        order: "node_id_ascending",
        next_node_id: "audit",
        queued: ["audit", "approve"],
        in_flight: [],
      }),
    ).toBe(false);
    expect(serializedFrontier(["b", "a", "b"])).toEqual(["a", "b"]);
    expect(commandNodeId([], ["z", "y"])).toBe("y");
    expect(api.debug_events_page_1.has_more).toBe(true);
    expect(api.debug_events_page_2.has_more).toBe(false);
  });

  it("builds the payload-free route paths", () => {
    expect(progressPath("mvp-slice", "nf-1")).toBe(
      "/projects/mvp-slice/executions/nf-1/progress",
    );
    expect(routeInspectionPath("mvp-slice", "debug-1", "route")).toBe(
      "/projects/mvp-slice/debug-sessions/debug-1/steps/route/route",
    );
    expect(api.route_inspection).toEqual({
      session_id: "debug-mvp-1",
      node_id: "route",
      port: "review",
      rule_index: 1,
    });
  });
});
