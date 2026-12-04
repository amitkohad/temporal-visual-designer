import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import ReleaseControls from "../src/ReleaseControls";
import { ProjectApiError } from "../src/project-api";
import type { ExecutionProgress } from "../src/graph-contract";
import api from "../../nexusflow/tests/fixtures/mvp_slice/api_responses.json";
import { subscribeRunProgress, type ReleaseClient } from "../src/release-api";

const digest =
  "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const connection = {
  organizationId: "acme",
  environmentId: "dev",
  token: "ui-private-token",
};

function mockClient(overrides: Partial<ReleaseClient> = {}): ReleaseClient {
  return {
    publish: vi.fn().mockResolvedValue({
      project_id: "hr",
      release_id: "rel-1",
      source_revision: 3,
      checksum: digest,
    }),
    getActivation: vi.fn().mockResolvedValue({ revision: 0, release_id: null }),
    activate: vi.fn().mockResolvedValue({
      revision: 1,
      release_id: "rel-1",
      project_id: "hr",
      operation_id: "act-1",
      previous_release_id: null,
      runtime_version: "proof.v1",
      configuration_revision: "local-v1",
      checksum: digest,
      actor_id: "alice",
      created_at: "2026-11-14T10:00:00+00:00",
    }),
    start: vi.fn().mockResolvedValue({
      execution_id: "run-42",
      release_id: "rel-1",
      configuration_revision: "local-v1",
      state: "accepted",
    }),
    getExecution: vi.fn().mockResolvedValue({
      release_id: "rel-1",
      definition_digest: digest,
      runtime_version: "proof.v1",
      node_id: "review",
      state: "waiting_approval",
      revision: 1,
      completed_nodes: ["start"],
    }),
    ...overrides,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("ReleaseControls critical path", () => {
  it("blocks publish when validationOk is false", async () => {
    const client = mockClient();
    render(
      <ReleaseControls
        connection={connection}
        projectId="hr"
        headRevision={3}
        workflowId="onboarding"
        validationOk={false}
        client={client}
      />,
    );
    expect(
      screen.getByText(/Publish is blocked until Designer validation passes/),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Publish release" }),
    ).toBeDisabled();
    await userEvent.click(
      screen.getByRole("button", { name: "Publish release" }),
    );
    expect(client.publish).not.toHaveBeenCalled();
  });

  it("publishes, activates, starts, polls status, and offers task deep-link", async () => {
    const client = mockClient();
    const onActivated = vi.fn();
    const onStarted = vi.fn();
    const onOpenTasks = vi.fn();
    const user = userEvent.setup();

    render(
      <ReleaseControls
        connection={connection}
        projectId="hr"
        headRevision={3}
        workflowId="onboarding"
        validationOk
        client={client}
        pollIntervalMs={20}
        onActivated={onActivated}
        onStarted={onStarted}
        onOpenTasks={onOpenTasks}
      />,
    );

    await waitFor(() =>
      expect(client.getActivation).toHaveBeenCalledWith("hr"),
    );

    await user.click(screen.getByRole("button", { name: "Publish release" }));
    await waitFor(() =>
      expect(client.publish).toHaveBeenCalledWith(
        "hr",
        3,
        expect.stringMatching(/^pub-/),
      ),
    );
    expect(await screen.findByText("rel-1")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Activate" }));
    await waitFor(() =>
      expect(client.activate).toHaveBeenCalledWith("hr", {
        releaseId: "rel-1",
        configurationRevision: "local-v1",
        operationId: expect.stringMatching(/^act-/),
        expectedRevision: 0,
        runtimeVersion: "proof.v1",
      }),
    );
    expect(onActivated).toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Start execution" }));
    await waitFor(() =>
      expect(client.start).toHaveBeenCalledWith("hr", {
        workflowId: "onboarding",
        idempotencyKey: expect.stringMatching(/^run-/),
        input: {},
        source: "manual",
      }),
    );
    expect(onStarted).toHaveBeenCalledWith("run-42");
    await waitFor(() =>
      expect(client.getExecution).toHaveBeenCalledWith("hr", "run-42"),
    );
    expect(
      await screen.findByText(/waiting_approval · node review/),
    ).toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: "Open tasks for this run" }),
    );
    expect(onOpenTasks).toHaveBeenCalledWith("run-42");
  });
});

describe("ReleaseControls start input", () => {
  async function activated(client: ReleaseClient) {
    const user = userEvent.setup();
    render(
      <ReleaseControls
        connection={connection}
        projectId="hr"
        headRevision={3}
        workflowId="onboarding"
        client={client}
        pollIntervalMs={20}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Publish release" }));
    await screen.findByText("rel-1");
    await user.click(screen.getByRole("button", { name: "Activate" }));
    await screen.findByText("Release activated.");
    return user;
  }

  it("starts with the JSON object typed in Start input", async () => {
    const client = mockClient();
    const user = await activated(client);
    const field = screen.getByLabelText("Start input JSON");
    await user.clear(field);
    await user.click(field);
    await user.paste('{"amount": 1500, "currency": "USD"}');
    await user.click(screen.getByRole("button", { name: "Start execution" }));
    await waitFor(() =>
      expect(client.start).toHaveBeenCalledWith(
        "hr",
        expect.objectContaining({ input: { amount: 1500, currency: "USD" } }),
      ),
    );
  });

  it("refuses to start with input that is not a JSON object", async () => {
    const client = mockClient();
    const user = await activated(client);
    const field = screen.getByLabelText("Start input JSON");
    await user.clear(field);
    await user.click(field);
    await user.paste("[1]");
    await user.click(screen.getByRole("button", { name: "Start execution" }));
    expect(
      await screen.findByText("Start input must be a JSON object."),
    ).toBeInTheDocument();
    expect(client.start).not.toHaveBeenCalled();
  });
});

describe("ReleaseControls graph.v1 path (fake client, not a live backend)", () => {
  const graphActivation = {
    revision: 1,
    release_id: "rel-1",
    project_id: "hr",
    operation_id: "act-1",
    previous_release_id: null,
    runtime_version: "graph.v1",
    configuration_revision: "local-v1",
    checksum: digest,
    actor_id: "alice",
    created_at: "2026-11-14T10:00:00+00:00",
  };
  const running = {
    ...api.progress.completed,
    run_state: "running",
    nodes: api.progress.completed.nodes.map((node) =>
      node.node_id === "approve"
        ? { ...node, state: "running" }
        : node.state === "completed"
          ? node
          : { ...node, state: "pending", skip_reason: null },
    ),
  } as unknown as ExecutionProgress;
  const completed = api.progress.completed as unknown as ExecutionProgress;

  function graphClient(overrides: Partial<ReleaseClient> = {}) {
    return mockClient({
      activate: vi.fn().mockResolvedValue(graphActivation),
      resolveRuntime: vi.fn().mockResolvedValue({ runtimeVersion: "graph.v1" }),
      getProgress: vi
        .fn()
        .mockResolvedValueOnce(running)
        .mockResolvedValue(completed),
      ...overrides,
    });
  }

  async function publishActivateStart(
    user: ReturnType<typeof userEvent.setup>,
  ) {
    await user.click(screen.getByRole("button", { name: "Publish release" }));
    await screen.findByText("rel-1");
    await user.click(screen.getByRole("button", { name: "Activate" }));
    await screen.findByText("Release activated.");
    await user.click(screen.getByRole("button", { name: "Start execution" }));
  }

  it("resolves graph.v1, activates with it, and publishes progress until terminal", async () => {
    const client = graphClient();
    const user = userEvent.setup();
    const seen: (ExecutionProgress | null)[] = [];
    const unsubscribe = subscribeRunProgress("hr", (value) => seen.push(value));
    const onProgress = vi.fn();
    render(
      <ReleaseControls
        connection={connection}
        projectId="hr"
        headRevision={3}
        workflowId="mvp-slice"
        client={client}
        pollIntervalMs={10}
        onProgress={onProgress}
      />,
    );
    await publishActivateStart(user);
    expect(client.resolveRuntime).toHaveBeenCalledWith("hr", "mvp-slice", 3);
    expect(client.activate).toHaveBeenCalledWith(
      "hr",
      expect.objectContaining({ runtimeVersion: "graph.v1" }),
    );
    await waitFor(() =>
      expect(screen.getByText(/Run progress: completed/)).toBeInTheDocument(),
    );
    expect(seen.at(-1)).toEqual(completed);
    expect(seen).toContainEqual(running);
    expect(onProgress).toHaveBeenCalledWith(completed);
    const calls = vi.mocked(client.getProgress!).mock.calls.length;
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(vi.mocked(client.getProgress!).mock.calls.length).toBe(calls);
    unsubscribe();
  });

  it("does not poll progress for proof.v1 runs", async () => {
    const client = graphClient({
      resolveRuntime: vi.fn().mockResolvedValue({ runtimeVersion: "proof.v1" }),
      activate: mockClient().activate,
    });
    const user = userEvent.setup();
    render(
      <ReleaseControls
        connection={connection}
        projectId="hr"
        headRevision={3}
        workflowId="onboarding"
        client={client}
        pollIntervalMs={10}
      />,
    );
    await publishActivateStart(user);
    await waitFor(() => expect(client.getExecution).toHaveBeenCalled());
    expect(client.activate).toHaveBeenCalledWith(
      "hr",
      expect.objectContaining({ runtimeVersion: "proof.v1" }),
    );
    expect(client.getProgress).not.toHaveBeenCalled();
  });

  it("blocks publish when the head moved since the runtime was derived", async () => {
    const client = graphClient({
      resolveRuntime: vi
        .fn()
        .mockRejectedValue(new ProjectApiError("conflict")),
    });
    const user = userEvent.setup();
    render(
      <ReleaseControls
        connection={connection}
        projectId="hr"
        headRevision={3}
        workflowId="mvp-slice"
        client={client}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Publish release" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/conflicting/i);
    expect(client.publish).not.toHaveBeenCalled();
  });

  it("keeps showing an unavailable progress route without losing run status", async () => {
    const client = graphClient({
      getProgress: vi
        .fn()
        .mockRejectedValue(new ProjectApiError("unavailable")),
    });
    const user = userEvent.setup();
    render(
      <ReleaseControls
        connection={connection}
        projectId="hr"
        headRevision={3}
        workflowId="mvp-slice"
        client={client}
        pollIntervalMs={10}
      />,
    );
    await publishActivateStart(user);
    expect(
      await screen.findByText(/Run progress: .*unavailable/i),
    ).toBeVisible();
    expect(
      await screen.findByText(/waiting_approval · node review/),
    ).toBeInTheDocument();
  });

  it("retries a lost publish response with the same key and one release (F02-A02/A03 fake-client slice)", async () => {
    const releases = new Map<string, unknown>();
    const publish = vi
      .fn<ReleaseClient["publish"]>()
      .mockImplementation(async (projectId, revision, key) => {
        if (!releases.has(key))
          releases.set(key, {
            project_id: projectId,
            release_id: `rel-${releases.size + 1}`,
            source_revision: revision,
            checksum: digest,
          });
        if (releases.size === 1 && publish.mock.calls.length === 1)
          throw new ProjectApiError("unavailable");
        return releases.get(key) as never;
      });
    const client = graphClient({ publish });
    const user = userEvent.setup();
    render(
      <ReleaseControls
        connection={connection}
        projectId="hr"
        headRevision={3}
        workflowId="mvp-slice"
        client={client}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Publish release" }));
    await screen.findByRole("alert");
    await user.click(screen.getByRole("button", { name: "Publish release" }));
    await screen.findByText("rel-1");
    expect(publish).toHaveBeenCalledTimes(2);
    expect(publish.mock.calls[0][2]).toBe(publish.mock.calls[1][2]);
    expect(releases.size).toBe(1);
  });

  it("keeps the same activation operation after a conflict so a retry cannot double-activate", async () => {
    const activate = vi
      .fn<ReleaseClient["activate"]>()
      .mockRejectedValueOnce(new ProjectApiError("conflict"))
      .mockResolvedValue(graphActivation as never);
    const client = graphClient({ activate });
    const user = userEvent.setup();
    render(
      <ReleaseControls
        connection={connection}
        projectId="hr"
        headRevision={3}
        workflowId="mvp-slice"
        client={client}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Publish release" }));
    await screen.findByText("rel-1");
    await user.click(screen.getByRole("button", { name: "Activate" }));
    await screen.findByRole("alert");
    await user.click(screen.getByRole("button", { name: "Activate" }));
    await screen.findByText("Release activated.");
    expect(activate).toHaveBeenCalledTimes(2);
    expect(activate.mock.calls[0][1].operationId).toBe(
      activate.mock.calls[1][1].operationId,
    );
  });
});
