import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import DebuggerPanel from "../src/DebuggerPanel";
import type { DebuggerClient } from "../src/debugger-api";
import type { ProjectClient } from "../src/project-api";
import api from "../../nexusflow/tests/fixtures/mvp_slice/api_responses.json";
import golden from "../../nexusflow/tests/fixtures/mvp_slice/expected_debug_events.json";

const digest =
  "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const connection = {
  organizationId: "local-demo",
  environmentId: "dev",
  token: "ui-private-token",
};

const session = {
  session_id: "sess-1",
  project_id: "welcome",
  source_revision: 1,
  workflow_id: "welcome",
  configuration_revision: "local-v1",
  definition_digest: digest,
  actor_id: "alice",
  created_at: "2026-11-15T00:00:00Z",
  execution_id: "exec-1",
  temporal_run_id: "run-1",
  state: "started" as const,
};

const snapshot = {
  release_id: "rel-1",
  definition_digest: digest,
  runtime_version: "proof.v1",
  node_id: "wait",
  state: "paused",
  revision: 0,
  completed_nodes: ["start"],
};

function mockDebugger(overrides: Partial<DebuggerClient> = {}): DebuggerClient {
  return {
    listSessions: vi.fn().mockResolvedValue({ items: [], next_cursor: null }),
    startSession: vi.fn().mockResolvedValue(session),
    getStatus: vi.fn().mockResolvedValue({ session, snapshot }),
    reconnect: vi.fn().mockResolvedValue({
      session_id: "sess-1",
      snapshot,
      breakpoints: ["wait"],
      earliest_sequence: 0,
      latest_sequence: 1,
      next_after: 1,
    }),
    listEvents: vi.fn().mockResolvedValue({
      session_id: "sess-1",
      events: [
        {
          sequence: 1,
          kind: "paused",
          node_id: "wait",
          state: "paused",
          revision: 0,
        },
      ],
      earliest_sequence: 1,
      latest_sequence: 1,
      next_after: 1,
      has_more: false,
      gap: false,
    }),
    sendCommand: vi
      .fn()
      .mockResolvedValue({ command_id: "cmd-1", revision: 1 }),
    getBreakpoints: vi.fn().mockResolvedValue({
      session_id: "sess-1",
      revision: 0,
      breakpoints: ["wait"],
    }),
    replaceBreakpoints: vi
      .fn()
      .mockResolvedValue({ command_id: "bp-1", revision: 0 }),
    inspectInputs: vi.fn().mockResolvedValue({
      session_id: "sess-1",
      workflow_id: "welcome",
      source_revision: 1,
      definition_digest: digest,
      values: { public: "visible" },
      redacted_paths: ["private"],
      truncated: false,
    }),
    inspectStepInput: vi.fn(),
    inspectStepOutput: vi.fn(),
    inspectRoute: vi.fn(),
    rerun: vi.fn(),
    ...overrides,
  };
}

function mockProjects(): ProjectClient {
  return {
    listProjects: vi
      .fn()
      .mockResolvedValue([
        { project_id: "welcome", name: "Welcome", head_revision: 1 },
      ]),
    readProject: vi.fn(),
    saveProject: vi.fn(),
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("DebuggerPanel critical path", () => {
  it("connects, starts a session, steps, and inspects workflow inputs", async () => {
    const client = mockDebugger();
    const projects = mockProjects();
    const user = userEvent.setup();
    render(
      <DebuggerPanel
        onClose={() => undefined}
        connection={connection}
        initialProjectId="welcome"
        initialWorkflowId="welcome"
        initialSourceRevision={1}
        client={client}
        projectClient={projects}
        pollIntervalMs={60_000}
      />,
    );

    expect(
      await screen.findByRole("heading", { name: "Debugger" }),
    ).toBeVisible();
    await waitFor(() => expect(projects.listProjects).toHaveBeenCalled());
    expect(screen.getByText(/Host needs enable-debugger/)).toBeInTheDocument();

    await user.clear(
      screen.getByLabelText("Breakpoints (comma-separated node IDs)"),
    );
    await user.type(
      screen.getByLabelText("Breakpoints (comma-separated node IDs)"),
      "wait",
    );
    await user.click(
      screen.getByRole("button", { name: "Start debug session" }),
    );

    await waitFor(() =>
      expect(client.startSession).toHaveBeenCalledWith(
        "welcome",
        expect.objectContaining({
          workflow_id: "welcome",
          source_revision: 1,
          mode: "real",
          breakpoints: ["wait"],
        }),
      ),
    );
    expect(
      await screen.findByText(/Started debug session sess-1/),
    ).toBeInTheDocument();
    expect(screen.getByText(/Runtime/)).toBeInTheDocument();
    expect(
      screen.getByText("paused", { selector: "strong" }),
    ).toBeInTheDocument();

    const controls = screen.getByLabelText("Runtime controls");
    await user.click(
      within(controls).getByRole("button", { name: "Step over" }),
    );
    await waitFor(() =>
      expect(client.sendCommand).toHaveBeenCalledWith(
        "welcome",
        "sess-1",
        expect.objectContaining({
          action: "step_over",
          node_id: "wait",
          expected_revision: 0,
        }),
      ),
    );

    await user.click(screen.getByRole("button", { name: "Workflow inputs" }));
    await waitFor(() => expect(client.inspectInputs).toHaveBeenCalled());
    expect(await screen.findByText(/"public": "visible"/)).toBeInTheDocument();
    expect(screen.getByText(/Redacted paths: private/)).toBeInTheDocument();
  });

  it("surfaces forbidden when the debugger provider is denied", async () => {
    const { ProjectApiError } = await import("../src/project-api");
    const client = mockDebugger({
      startSession: vi.fn().mockRejectedValue(new ProjectApiError("forbidden")),
    });
    const user = userEvent.setup();
    render(
      <DebuggerPanel
        onClose={() => undefined}
        connection={connection}
        initialProjectId="welcome"
        client={client}
        projectClient={mockProjects()}
        pollIntervalMs={60_000}
      />,
    );
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Start debug session" }),
      ).toBeEnabled(),
    );
    await user.click(
      screen.getByRole("button", { name: "Start debug session" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /Dev-only for the session owner/,
    );
  });

  it("steps a graph.v1 fork in node-id order and inspects the decision route", async () => {
    const graphSession = { ...api.debug_status.session };
    const atApprove = {
      session: graphSession,
      snapshot: {
        ...api.debug_status.snapshot,
        node_id: "approve",
        revision: 2,
      },
      frontier: golden.frontier_at_pause["15"],
    };
    const atAudit = api.debug_status;
    const getStatus = vi
      .fn()
      .mockResolvedValueOnce(atApprove)
      .mockResolvedValue(atAudit);
    const client = mockDebugger({
      startSession: vi.fn().mockResolvedValue(graphSession),
      getStatus,
      reconnect: vi
        .fn()
        .mockResolvedValueOnce({
          session_id: graphSession.session_id,
          snapshot: atApprove.snapshot,
          breakpoints: [],
          earliest_sequence: 1,
          latest_sequence: 15,
          next_after: 15,
          frontier: atApprove.frontier,
        })
        .mockResolvedValue({
          session_id: graphSession.session_id,
          snapshot: atAudit.snapshot,
          breakpoints: [],
          earliest_sequence: 1,
          latest_sequence: 20,
          next_after: 20,
          frontier: atAudit.frontier,
        }),
      listEvents: vi.fn().mockResolvedValue({
        ...api.debug_events_page_1,
        events: golden.events.slice(8, 15),
      }),
      sendCommand: vi
        .fn()
        .mockResolvedValue({ command_id: "step-approve", revision: 3 }),
      inspectRoute: vi.fn().mockResolvedValue(api.route_inspection),
    });
    const user = userEvent.setup();
    render(
      <DebuggerPanel
        onClose={() => undefined}
        connection={connection}
        initialProjectId="mvp-slice"
        initialWorkflowId="mvp-slice"
        client={client}
        projectClient={mockProjects()}
        pollIntervalMs={60_000}
      />,
    );
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Start debug session" }),
      ).toBeEnabled(),
    );
    await user.selectOptions(
      screen.getByLabelText("Interpreter (runtime version)"),
      "graph.v1",
    );
    await user.click(
      screen.getByRole("button", { name: "Start debug session" }),
    );
    await waitFor(() =>
      expect(client.startSession).toHaveBeenCalledWith(
        "mvp-slice",
        expect.objectContaining({ runtime_version: "graph.v1" }),
      ),
    );
    const frontier = await screen.findByLabelText("Serialized frontier");
    expect(frontier).toHaveTextContent(
      "next approve · queued approve, audit · in flight none",
    );
    expect(
      screen.getByText(/#10 decision_routed · running · route · port review/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/#15 paused · paused · approve · branch fork.branch_1/),
    ).toBeInTheDocument();

    const controls = screen.getByLabelText("Runtime controls");
    await user.click(
      within(controls).getByRole("button", { name: "Step over" }),
    );
    await waitFor(() =>
      expect(client.sendCommand).toHaveBeenCalledWith(
        "mvp-slice",
        graphSession.session_id,
        expect.objectContaining({ node_id: "approve", expected_revision: 2 }),
      ),
    );
    expect(
      await screen.findByLabelText("Serialized frontier"),
    ).toHaveTextContent("next audit · queued audit · in flight approve");
    const overlay = screen.getByLabelText("Debugger canvas overlay");
    expect(
      within(overlay).getByRole("button", { name: /approve.*in flight/ }),
    ).toBeInTheDocument();

    await user.clear(screen.getByLabelText("Selected node"));
    await user.type(screen.getByLabelText("Selected node"), "route");
    await user.click(screen.getByRole("button", { name: "Decision route" }));
    await waitFor(() =>
      expect(client.inspectRoute).toHaveBeenCalledWith(
        "mvp-slice",
        graphSession.session_id,
        "route",
      ),
    );
    expect(await screen.findByLabelText("Decision route")).toHaveTextContent(
      "Took port review (matched rule 2, index 1)",
    );
  });

  it("keeps proof.v1 starts free of a runtime_version field", async () => {
    const client = mockDebugger();
    const user = userEvent.setup();
    render(
      <DebuggerPanel
        onClose={() => undefined}
        connection={connection}
        initialProjectId="welcome"
        client={client}
        projectClient={mockProjects()}
        pollIntervalMs={60_000}
      />,
    );
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Start debug session" }),
      ).toBeEnabled(),
    );
    await user.click(
      screen.getByRole("button", { name: "Start debug session" }),
    );
    await waitFor(() => expect(client.startSession).toHaveBeenCalled());
    const request = vi.mocked(client.startSession).mock.calls[0][1];
    expect(request).not.toHaveProperty("runtime_version");
    expect(
      screen.queryByRole("button", { name: "Decision route" }),
    ).not.toBeInTheDocument();
  });

  it("keeps the inspector selection while status polling continues", async () => {
    const client = mockDebugger();
    const user = userEvent.setup();
    render(
      <DebuggerPanel
        onClose={() => undefined}
        connection={connection}
        initialProjectId="welcome"
        client={client}
        projectClient={mockProjects()}
        pollIntervalMs={20}
      />,
    );
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Start debug session" }),
      ).toBeEnabled(),
    );
    await user.click(
      screen.getByRole("button", { name: "Start debug session" }),
    );
    await screen.findByText(/Started debug session sess-1/);
    fireEvent.change(screen.getByLabelText("Selected node"), {
      target: { value: "start" },
    });
    const polls = vi.mocked(client.getStatus).mock.calls.length;
    await waitFor(() =>
      expect(vi.mocked(client.getStatus).mock.calls.length).toBeGreaterThan(
        polls + 2,
      ),
    );
    expect(screen.getByLabelText("Selected node")).toHaveValue("start");
  });
});
