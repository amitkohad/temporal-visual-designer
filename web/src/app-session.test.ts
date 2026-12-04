import { describe, expect, it } from "vitest";
import {
  emptyPublishGate,
  releaseTargetsFromGate,
  tasksRunFilter,
  type ActiveRun,
} from "./app-session";
import type { DesignerPublishGate } from "./Projects";

const connection = {
  organizationId: "local-demo",
  environmentId: "dev",
  token: "test-token",
};

describe("releaseTargetsFromGate", () => {
  it("returns null until connection, project, revision, and workflow are set", () => {
    expect(releaseTargetsFromGate(emptyPublishGate)).toBeNull();
    const partial: DesignerPublishGate = {
      ...emptyPublishGate,
      connection,
      projectId: "demo",
      headRevision: 1,
    };
    expect(releaseTargetsFromGate(partial)).toBeNull();
  });

  it("returns mount targets when the Designer gate is complete", () => {
    const gate: DesignerPublishGate = {
      connection,
      projectId: "demo",
      headRevision: 3,
      workflowId: "main",
      validationIssues: [],
      publishBlocked: true,
    };
    expect(releaseTargetsFromGate(gate)).toEqual({
      connection,
      projectId: "demo",
      headRevision: 3,
      workflowId: "main",
    });
  });
});

describe("tasksRunFilter", () => {
  const active = (run_state: string, projectId = "demo"): ActiveRun => ({
    projectId,
    progress: {
      execution_id: "run-9",
      release_id: "rel-1",
      definition_digest: "sha256:" + "a".repeat(64),
      runtime_version: "graph.v1",
      run_state,
      revision: 3,
      nodes: [],
    } as ActiveRun["progress"],
  });

  it("prefers an explicit deep-link run", () => {
    expect(tasksRunFilter("run-1", active("waiting_approval"), "demo")).toBe(
      "run-1",
    );
  });

  it("follows the overlay run only while it waits for a human in this project", () => {
    expect(tasksRunFilter("", active("waiting_approval"), "demo")).toBe(
      "run-9",
    );
    expect(tasksRunFilter("", active("running"), "demo")).toBe("");
    expect(tasksRunFilter("", active("completed"), "demo")).toBe("");
    expect(tasksRunFilter("", active("waiting_approval"), "other")).toBe("");
    expect(tasksRunFilter("", null, "demo")).toBe("");
  });
});
