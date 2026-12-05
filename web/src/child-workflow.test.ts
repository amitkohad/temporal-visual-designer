import { describe, expect, it } from "vitest";
import {
  childWorkflowConfigProblem,
  childWorkflowMappingFields,
  defaultChildWorkflowConfig,
  parseChildWorkflowConfig,
  setChildWorkflowConfig,
} from "./child-workflow";
import type { ProjectDocument } from "./model";

function document(): ProjectDocument {
  return {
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
        id: "subworkflow-1",
        kind: "subworkflow",
        label: "Child",
        description: "",
        x: 200,
        y: 200,
        childWorkflow: defaultChildWorkflowConfig(),
      },
      {
        id: "end",
        kind: "end",
        label: "End",
        description: "",
        x: 300,
        y: 300,
      },
    ],
    edges: [
      { id: "e0", source: "start", target: "subworkflow-1" },
      { id: "e1", source: "subworkflow-1", target: "end" },
    ],
  };
}

describe("child-workflow config", () => {
  it("parses await/abandon wire mappings", () => {
    expect(
      parseChildWorkflowConfig({
        workflow_id: "helper",
        completion: "abandon",
        input: { n: 1 },
      }),
    ).toEqual({
      workflowId: "helper",
      completion: "abandon",
      input: { n: 1 },
    });
    expect(parseChildWorkflowConfig({ workflow_id: "helper" })).toEqual({
      workflowId: "helper",
      completion: "await",
      input: {},
    });
    expect(parseChildWorkflowConfig({ workflow_id: "" })).toEqual({
      workflowId: "",
      completion: "await",
      input: {},
    });
    expect(() =>
      parseChildWorkflowConfig({ workflow_id: "helper", completion: "nope" }),
    ).toThrow();
  });

  it("rejects self-reference and missing targets", () => {
    expect(
      childWorkflowConfigProblem(
        defaultChildWorkflowConfig("flow"),
        ["flow", "helper"],
        "flow",
      ),
    ).toMatch(/own workflow/i);
    expect(
      childWorkflowConfigProblem(
        defaultChildWorkflowConfig("absent"),
        ["flow", "helper"],
        "flow",
      ),
    ).toMatch(/exists/i);
    expect(
      childWorkflowMappingFields(
        defaultChildWorkflowConfig("helper"),
      ).workflow_id,
    ).toBe("helper");
  });

  it("updates a subworkflow node", () => {
    const next = setChildWorkflowConfig(
      document(),
      "subworkflow-1",
      {
        workflowId: "helper",
        completion: "abandon",
        input: { ok: true },
      },
      ["flow", "helper"],
      "flow",
    );
    expect(next.ok).toBe(true);
    if (!next.ok) return;
    expect(
      next.document.nodes.find((node) => node.id === "subworkflow-1")
        ?.childWorkflow,
    ).toEqual({
      workflowId: "helper",
      completion: "abandon",
      input: { ok: true },
    });
  });
});
