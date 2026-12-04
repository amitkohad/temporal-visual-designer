import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import Tasks from "../src/Tasks";

// HT-T03a: slice-oriented Tasks UI acceptance against a fake task HTTP server.
// These tests use fakes only; they do not establish real-backend or browser acceptance.

const TOKEN = "slice-private-token";
const BASE = "/api/v1/organizations/local-demo/environments/dev/tasks";
const CONNECTION = {
  organizationId: "local-demo",
  environmentId: "dev",
  token: TOKEN,
};

type FakeTask = {
  id: string;
  run: string;
  node: string;
  revision: number;
  status: "pending" | "approved" | "rejected";
  hasForm: boolean;
};

function json(value: unknown, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function view(task: FakeTask) {
  return {
    task_id: task.id,
    scope: { organization_id: "local-demo", environment_id: "dev" },
    request: {
      run_id: task.run,
      node_invocation_id: task.node,
      definition_revision: "r1",
      rule: "any_one",
      user_ids: ["user-1"],
      group_ids: [],
    },
    eligible_approver_ids: ["user-1"],
    status: task.status,
    revision: task.revision,
    decisions: [],
    assignment_history: [],
    delegation_history: [],
    stage_assignments: [],
    stage_index: 0,
    created_at: "2026-11-14T09:00:00+00:00",
  };
}

function formView(task: FakeTask) {
  return {
    revision: task.revision,
    fields: [
      {
        field_id: "confirmed",
        label: "Confirm request",
        schema_json: '{"type":"boolean","const":true}',
        editable: true,
        required: true,
        write_only: false,
      },
      {
        field_id: "notes",
        label: "Notes",
        schema_json: '{"type":"string"}',
        editable: true,
        required: false,
        write_only: false,
      },
    ],
    values_json: "{}",
  };
}

type Hooks = {
  decide?: (
    task: FakeTask,
    body: { command_id: string; expected_revision: number; decision: string },
    attempt: number,
  ) => Response | undefined;
  submit?: (task: FakeTask) => Response | undefined;
  read?: (task: FakeTask) => Response | undefined;
};

function fakeServer(tasks: FakeTask[], hooks: Hooks = {}) {
  const decisions: {
    task_id: string;
    command_id: string;
    expected_revision: number;
    decision: string;
  }[] = [];
  const receipts = new Map<string, FakeTask>();
  const listQueries: string[] = [];
  let attempts = 0;
  const fetcher = vi.fn<typeof fetch>(async (url, init) => {
    const full = String(url);
    expect(full.startsWith(BASE)).toBe(true);
    const [path, query = ""] = full.slice(BASE.length).split("?");
    const method = init?.method ?? "GET";
    if (path === "" && method === "GET") {
      listQueries.push(query);
      const params = new URLSearchParams(query);
      const run = params.get("run_id");
      return json({
        items: tasks
          .filter((t) => t.status === "pending")
          .filter((t) => run === null || t.run === run)
          .map(view),
        next_offset: null,
      });
    }
    const match = /^\/([^/]+)(\/form|\/decisions)?$/.exec(path);
    const task = tasks.find((t) => t.id === match?.[1]);
    if (!match || !task) return json({ code: "not_found" }, 404);
    if (match[2] === undefined && method === "GET") {
      return hooks.read?.(task) ?? json(view(task));
    }
    if (match[2] === "/form" && method === "GET") {
      return task.hasForm ? json(formView(task)) : json({}, 404);
    }
    if (match[2] === "/form" && method === "POST") {
      const early = hooks.submit?.(task);
      if (early) return early;
      const body = JSON.parse(String(init?.body));
      if (body.expected_revision !== task.revision)
        return json({ code: "conflict" }, 409);
      task.revision += 1;
      return json({ revision: task.revision });
    }
    if (match[2] === "/decisions" && method === "POST") {
      const body = JSON.parse(String(init?.body));
      decisions.push({ task_id: task.id, ...body });
      attempts += 1;
      const early = hooks.decide?.(task, body, attempts);
      if (early) return early;
      const receipt = receipts.get(body.command_id);
      if (receipt) return json(view(receipt));
      if (task.status !== "pending" || body.expected_revision !== task.revision)
        return json({ code: "conflict" }, 409);
      if (task.hasForm && body.decision === "approve" && task.revision === 1)
        return json({ code: "conflict" }, 409);
      task.status = body.decision === "approve" ? "approved" : "rejected";
      task.revision += 1;
      receipts.set(body.command_id, task);
      return json(view(task));
    }
    return json({ code: "not_found" }, 404);
  });
  vi.stubGlobal("fetch", fetcher);
  return { fetcher, decisions, listQueries };
}

function make(overrides: Partial<FakeTask> = {}): FakeTask {
  return {
    id: "task-a",
    run: "run-42",
    node: "manager-approval",
    revision: 1,
    status: "pending",
    hasForm: false,
    ...overrides,
  };
}

async function open(taskId: string) {
  const user = userEvent.setup();
  await user.click(
    await screen.findByRole("button", { name: `Open task ${taskId}` }),
  );
  await screen.findByLabelText("Task detail");
  await waitFor(() =>
    expect(
      within(screen.getByLabelText("Task detail")).getByText(
        new RegExp(`Task ${taskId}`),
      ),
    ).toBeInTheDocument(),
  );
  return user;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Tasks UI approval slice (fake HTTP)", () => {
  it("opens filtered to the deep-linked run and approves one of several concurrent tasks once", async () => {
    const tasks = [
      make({ id: "task-a", node: "branch-approval" }),
      make({ id: "task-b", node: "second-approval" }),
      make({ id: "task-other", run: "run-99", node: "other-run" }),
    ];
    const { decisions, listQueries } = fakeServer(tasks);
    render(<Tasks connection={CONNECTION} initialRunId="run-42" />);
    await screen.findByRole("button", { name: "Open task task-a" });
    expect(listQueries[0]).toContain("run_id=run-42");
    expect(screen.getByLabelText("Filter by run ID")).toHaveValue("run-42");
    expect(
      screen.queryByRole("button", { name: "Open task task-other" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Open task task-b" }),
    ).toBeInTheDocument();

    const user = await open("task-a");
    await user.click(screen.getByRole("button", { name: "Approve" }));
    await screen.findByText(/Task approved\. Run run-42 receives the approval/);
    expect(decisions).toHaveLength(1);
    expect(decisions[0]).toMatchObject({
      task_id: "task-a",
      expected_revision: 1,
      decision: "approve",
    });
    expect(tasks[1].status).toBe("pending");
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Open task task-a" }),
      ).not.toBeInTheDocument(),
    );
    expect(
      screen.getByRole("button", { name: "Open task task-b" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Choose a task")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  });

  it("follows a changed deep-link run id", async () => {
    const tasks = [
      make({ id: "task-a", run: "run-1" }),
      make({ id: "task-b", run: "run-2" }),
    ];
    fakeServer(tasks);
    const { rerender } = render(
      <Tasks connection={CONNECTION} initialRunId="run-1" />,
    );
    await screen.findByRole("button", { name: "Open task task-a" });
    rerender(<Tasks connection={CONNECTION} initialRunId="run-2" />);
    await screen.findByRole("button", { name: "Open task task-b" });
    expect(screen.getByLabelText("Filter by run ID")).toHaveValue("run-2");
    expect(
      screen.queryByRole("button", { name: "Open task task-a" }),
    ).not.toBeInTheDocument();
  });

  it("rejects a task and reports the outcome for the run", async () => {
    const tasks = [make()];
    const { decisions } = fakeServer(tasks);
    render(<Tasks connection={CONNECTION} initialRunId="run-42" />);
    const user = await open("task-a");
    await user.click(screen.getByRole("button", { name: "Reject" }));
    await screen.findByText(
      /Task rejected\. Run run-42 receives the rejection/,
    );
    expect(decisions).toEqual([
      expect.objectContaining({ decision: "reject", expected_revision: 1 }),
    ]);
    expect(tasks[0].status).toBe("rejected");
  });

  it("recovers from a stale revision without changing task state", async () => {
    const tasks = [make()];
    const { decisions } = fakeServer(tasks);
    render(<Tasks connection={CONNECTION} initialRunId="run-42" />);
    const user = await open("task-a");
    tasks[0].revision = 3;
    await user.click(screen.getByRole("button", { name: "Approve" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /changed to revision 3/,
    );
    expect(tasks[0].status).toBe("pending");
    expect(decisions).toHaveLength(1);
    const detail = screen.getByLabelText("Task detail");
    expect(detail).toHaveTextContent("revision 3");
    await user.click(screen.getByRole("button", { name: "Approve" }));
    await screen.findByText(/Task approved/);
    expect(decisions).toHaveLength(2);
    expect(decisions[1]).toMatchObject({
      expected_revision: 3,
      decision: "approve",
    });
    expect(decisions[1].command_id).not.toBe(decisions[0].command_id);
    expect(tasks[0].status).toBe("approved");
  });

  it("clears the detail when another approver already decided", async () => {
    const tasks = [make()];
    fakeServer(tasks);
    render(<Tasks connection={CONNECTION} initialRunId="run-42" />);
    const user = await open("task-a");
    tasks[0].status = "approved";
    tasks[0].revision = 2;
    await user.click(screen.getByRole("button", { name: "Reject" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /already approved\. Nothing was changed/,
    );
    expect(screen.getByText("Choose a task")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Open task task-a" }),
    ).not.toBeInTheDocument();
  });

  it("denies a foreign user without changing task state", async () => {
    const tasks = [make()];
    const { decisions } = fakeServer(tasks, {
      decide: () => json({ code: "forbidden" }, 403),
    });
    render(<Tasks connection={CONNECTION} initialRunId="run-42" />);
    const user = await open("task-a");
    await user.click(screen.getByRole("button", { name: "Approve" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /not an eligible approver.*not changed/,
    );
    expect(tasks[0].status).toBe("pending");
    expect(decisions).toHaveLength(1);
    expect(screen.getByLabelText("Task detail")).toHaveTextContent("pending");
    expect(screen.getByRole("button", { name: "Approve" })).toBeEnabled();
  });

  it("shows a safe denial when a foreign user opens a task", async () => {
    const tasks = [make()];
    fakeServer(tasks, { read: () => json({ code: "forbidden" }, 403) });
    render(<Tasks connection={CONNECTION} initialRunId="run-42" />);
    const user = userEvent.setup();
    await user.click(
      await screen.findByRole("button", { name: "Open task task-a" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "You do not have permission for these tasks.",
    );
    expect(screen.getByText("Choose a task")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  });

  it("retries a lost response with the same command so one decision is recorded", async () => {
    const tasks = [make()];
    const { decisions } = fakeServer(tasks, {
      decide: (task, body, attempt) => {
        if (attempt !== 1) return undefined;
        task.status = "approved";
        task.revision += 1;
        return json({ code: "unavailable" }, 503);
      },
    });
    render(<Tasks connection={CONNECTION} initialRunId="run-42" />);
    const user = await open("task-a");
    await user.click(screen.getByRole("button", { name: "Approve" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /same command is reused/,
    );
    await user.click(screen.getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(decisions).toHaveLength(2));
    expect(decisions[1].command_id).toBe(decisions[0].command_id);
    expect(decisions[1].expected_revision).toBe(decisions[0].expected_revision);
  });

  it("keeps the draft and refreshes the revision when form submit conflicts", async () => {
    const tasks = [make({ hasForm: true })];
    fakeServer(tasks, {
      submit: (task) => {
        if (task.revision !== 1) return undefined;
        task.revision = 2;
        return json({ code: "conflict" }, 409);
      },
    });
    render(<Tasks connection={CONNECTION} initialRunId="run-42" />);
    const user = await open("task-a");
    await user.click(await screen.findByLabelText(/Confirm request/));
    await user.type(screen.getByLabelText("Notes"), "Checked");
    await user.click(screen.getByRole("button", { name: "Submit form" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /changed to revision 2/,
    );
    expect(screen.getByLabelText("Notes")).toHaveValue("Checked");
    await user.click(screen.getByRole("button", { name: "Submit form" }));
    await screen.findByText(/Form saved at revision 3/);
  });

  it("explains the form gate and then approves after submission", async () => {
    const tasks = [make({ hasForm: true })];
    const { decisions } = fakeServer(tasks);
    render(<Tasks connection={CONNECTION} initialRunId="run-42" />);
    const user = await open("task-a");
    await user.click(screen.getByRole("button", { name: "Approve" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /blocked until the managed form is submitted/,
    );
    expect(tasks[0].status).toBe("pending");
    await user.click(screen.getByLabelText(/Confirm request/));
    await user.click(screen.getByRole("button", { name: "Submit form" }));
    await screen.findByText(/Form saved at revision 2/);
    await user.click(screen.getByRole("button", { name: "Approve" }));
    await screen.findByText(/Task approved/);
    expect(decisions.at(-1)).toMatchObject({ expected_revision: 2 });
    expect(tasks[0].status).toBe("approved");
  });

  it("never exposes the bearer token in rendered content", async () => {
    fakeServer([make()]);
    render(<Tasks connection={CONNECTION} initialRunId="run-42" />);
    await screen.findByRole("button", { name: "Open task task-a" });
    expect(document.body.textContent).not.toContain(TOKEN);
  });
});
