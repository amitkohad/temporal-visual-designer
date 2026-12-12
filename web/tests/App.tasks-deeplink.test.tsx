import { useEffect } from "react";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DesignerPublishGate } from "../src/Projects";
import type { ExecutionProgress } from "../src/graph-contract";
import type { ProjectConnection } from "../src/project-api";
import type { ReleaseControlsProps } from "../src/ReleaseControls";

const connection: ProjectConnection = {
  organizationId: "local-demo",
  environmentId: "dev",
  token: "test-token",
};

const gate: DesignerPublishGate = {
  connection,
  projectId: "purchase",
  headRevision: 2,
  workflowId: "purchase-requisition",
  validationIssues: [],
  publishBlocked: false,
};

vi.mock("../src/Projects", () => ({
  default: function MockProjects({
    releaseControls,
    onPublishGateChange,
  }: {
    releaseControls?: React.ReactNode;
    onPublishGateChange?: (next: DesignerPublishGate) => void;
  }) {
    useEffect(() => {
      onPublishGateChange?.(gate);
    }, [onPublishGateChange]);
    return (
      <div>
        <h1>Projects</h1>
        {releaseControls}
      </div>
    );
  },
}));

vi.mock("../src/ReleaseControls", () => ({
  default: function MockReleaseControls({
    onOpenTasks,
    onProgress,
  }: ReleaseControlsProps) {
    return (
      <div>
        <button
          type="button"
          onClick={() => {
            onProgress?.({
              execution_id: "nf-run-42",
              release_id: "rel-1",
              definition_digest: "sha256:demo",
              runtime_version: "graph.v1",
              run_state: "waiting_approval",
              revision: 1,
              nodes: [],
            } satisfies ExecutionProgress);
            onOpenTasks?.("nf-run-42");
          }}
        >
          Open tasks for this run
        </button>
      </div>
    );
  },
}));

vi.mock("../src/Tasks", () => ({
  default: function MockTasks({
    initialRunId,
    connection: session,
    onClose,
  }: {
    initialRunId?: string;
    connection?: ProjectConnection;
    onClose?: () => void;
  }) {
    return (
      <div>
        <h1>Task portal</h1>
        <label htmlFor="task-run-filter">Filter by run ID</label>
        <input id="task-run-filter" readOnly value={initialRunId ?? ""} />
        <span data-testid="tasks-org">{session?.organizationId ?? ""}</span>
        {onClose ? (
          <button type="button" onClick={onClose}>
            Close
          </button>
        ) : null}
      </div>
    );
  },
}));

import App from "../src/App";

describe("App ReleaseControls → Tasks deep link (HT-T03a-2)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("opens Tasks filtered to the run when ReleaseControls deep-links", async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole("button", { name: "Projects" }));
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Open tasks for this run" }),
      ).toBeVisible(),
    );

    await user.click(
      screen.getByRole("button", { name: "Open tasks for this run" }),
    );

    expect(screen.getByRole("heading", { name: "Task portal" })).toBeVisible();
    expect(screen.getByLabelText("Filter by run ID")).toHaveValue("nf-run-42");
    expect(screen.getByTestId("tasks-org")).toHaveTextContent("local-demo");
  });

  it("returns to Projects with the shared session after Close", async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole("button", { name: "Projects" }));
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Open tasks for this run" }),
      ).toBeVisible(),
    );
    await user.click(
      screen.getByRole("button", { name: "Open tasks for this run" }),
    );
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.getByRole("heading", { name: "Projects" })).toBeVisible();
  });
});
