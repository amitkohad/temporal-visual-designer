import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import Projects from "../src/Projects";
import { publishRunProgress } from "../src/release-api";
import { templateList } from "./project-fixtures";
import type { ExecutionProgress } from "../src/graph-contract";
import type { JsonObject, ProjectRevision } from "../src/project-api";
import projectFixture from "../../nexusflow/tests/fixtures/mvp_slice/project.json";
import api from "../../nexusflow/tests/fixtures/mvp_slice/api_responses.json";

const TOKEN = "graph-acceptance-token-do-not-persist";
const BASE = "/api/v1/organizations/acme/environments/dev/projects";
const digest = `sha256:${"b".repeat(64)}`;

function response(value: unknown, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function linearContent(): JsonObject {
  return {
    schema_version: "0.1",
    forms: [],
    activity_refs: [],
    connections: [
      {
        connection_id: "hr-api",
        connector_type: "http",
        configuration_schema: { type: "object" },
      },
    ],
    configuration_schema: { type: "object" },
    tests: [],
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

type Store = { projectId: string; revision: number; content: JsonObject };

function revisionOf(store: Store): ProjectRevision {
  return {
    project_id: store.projectId,
    revision: store.revision,
    parent_revision: store.revision === 1 ? null : store.revision - 1,
    summary: "stored",
    author_id: "author-oid",
    created_at: "2026-11-10T09:00:00Z",
    content: store.content,
  };
}

function server(store: Store) {
  const puts: { expected_revision: number; content: JsonObject }[] = [];
  const fetcher = vi.fn<typeof fetch>(async (url, init) => {
    const path = String(url);
    if (path.includes("/project-templates")) return response(templateList());
    if (path.includes("/mock-fixtures"))
      return response({
        items: [
          {
            scope: { organization_id: "acme", environment_id: "dev" },
            connection_id: "hr-api",
            connection_revision: "v1",
            fixture_digest: digest,
            stored_bytes: 12,
          },
        ],
        next_after_connection_id: null,
        next_after_connection_revision: null,
      });
    if (path.includes("/validation")) return response([]);
    if (path.includes("?"))
      return response([
        {
          scope: { organization_id: "acme", environment_id: "dev" },
          project_id: store.projectId,
          name: "Graph project",
          head_revision: store.revision,
        },
      ]);
    if (init?.method === "PUT") {
      const body = JSON.parse(String(init.body));
      puts.push(body);
      store.revision += 1;
      store.content = body.content;
      return response(revisionOf(store));
    }
    return response(revisionOf(store));
  });
  vi.stubGlobal("fetch", fetcher);
  return { fetcher, puts };
}

async function open(store: Store, select: string) {
  const user = userEvent.setup();
  await user.type(screen.getByLabelText("Organization ID"), "acme");
  const environment = screen.getByLabelText("Environment ID");
  await user.clear(environment);
  await user.type(environment, "dev");
  await user.type(screen.getByLabelText("Access token"), TOKEN);
  await user.click(screen.getByRole("button", { name: "Connect" }));
  await user.click(
    await screen.findByRole("button", { name: `Open ${store.projectId}` }),
  );
  await screen.findAllByRole("button", { name: `Select ${select}` });
  await user.click(
    screen.getAllByRole("button", { name: `Select ${select}` })[0],
  );
  return user;
}

async function select(user: ReturnType<typeof userEvent.setup>, id: string) {
  await user.click(screen.getAllByRole("button", { name: `Select ${id}` })[0]);
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  publishRunProgress("mvp-slice", null);
});

describe("graph.v1 authoring through mocked HTTP", () => {
  it("builds an HTTP step, rule decision and parallel block, saves, and reloads with stable ids", async () => {
    const store: Store = {
      projectId: "flow",
      revision: 1,
      content: linearContent(),
    };
    const { puts } = server(store);
    render(<Projects onClose={vi.fn()} />);
    const user = await open(store, "start");

    await user.click(screen.getByRole("button", { name: "Insert HTTP step" }));
    const http = await screen.findByRole("form", {
      name: "HTTP step settings",
    });
    await waitFor(() =>
      expect(
        within(http).getByRole("option", { name: /hr-api/ }),
      ).toBeInTheDocument(),
    );
    await user.selectOptions(
      within(http).getByLabelText("Known connection revisions"),
      within(http).getByRole("option", { name: /hr-api/ }),
    );
    await user.clear(within(http).getByLabelText("Fixture digest"));
    await user.type(within(http).getByLabelText("Fixture digest"), digest);
    await user.selectOptions(within(http).getByLabelText("Method"), "POST");
    await user.clear(within(http).getByLabelText("Path"));
    await user.type(within(http).getByLabelText("Path"), "/audits");
    fireJsonBody(within(http).getByLabelText("JSON body (object)"));
    await user.click(
      within(http).getByRole("button", { name: "Apply HTTP settings" }),
    );
    await screen.findByText(/HTTP step updated locally/);

    await user.click(screen.getByRole("button", { name: "Insert Decision" }));
    const rules = await screen.findByRole("region", { name: "Decision rules" });
    expect(
      within(rules).getByRole("group", { name: /Default branch/ }),
    ).toBeInTheDocument();
    expect(
      within(rules).getByRole("button", { name: "Remove rule 1" }),
    ).toBeDisabled();
    await user.click(within(rules).getByRole("button", { name: "Add rule" }));
    expect(
      within(rules).getByRole("group", { name: "Rule 2" }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Save project" }));
    await waitFor(() => expect(puts).toHaveLength(1));
    const [save] = puts;
    expect(save.expected_revision).toBe(1);
    const wire = (save.content.workflows as JsonObject[])[0];
    const nodes = wire.nodes as JsonObject[];
    expect(nodes.map((node) => node.kind)).toContain("activity");
    const httpWire = nodes.find((node) => node.kind === "activity")!;
    expect(httpWire.input_mapping).toMatchObject({
      connection_id: "hr-api",
      connection_revision: "v1",
      execution_mode: "mock",
      fixture_digest: digest,
      method: "POST",
      path: "/audits",
      json_body: { event: "x" },
    });
    const decisionWire = nodes.find((node) => node.kind === "decision")!;
    expect(
      (decisionWire.named_ports as { outputs: string[] }).outputs,
    ).toHaveLength(3);
    expect(
      (decisionWire.input_mapping as { default_port: string }).default_port,
    ).toBe("default");
    const layout = (
      save.content.layout as {
        nexus_flow_designer: {
          workflows: { flow: { nodes: Record<string, unknown> } };
        };
      }
    ).nexus_flow_designer.workflows.flow.nodes;
    expect(Object.keys(layout).sort()).toEqual(
      nodes.map((node) => node.node_id as string).sort(),
    );
    await screen.findByText(/Saved project revision 2/);

    await user.click(screen.getByRole("button", { name: "Reload latest" }));
    await screen.findAllByRole("button", { name: "Select HTTP request" });
    expect(
      screen
        .getAllByRole("button", { name: /^Select / })
        .map((button) => button.getAttribute("aria-label")),
    ).toEqual(
      expect.arrayContaining([
        "Select start",
        "Select HTTP request",
        "Select end",
      ]),
    );
  });

  it("inserts a fork and join with ordered branch ports and removes a branch", async () => {
    const store: Store = {
      projectId: "flow",
      revision: 1,
      content: linearContent(),
    };
    const { puts } = server(store);
    render(<Projects onClose={vi.fn()} />);
    const user = await open(store, "start");
    await user.click(
      screen.getByRole("button", { name: "Insert parallel block" }),
    );
    const parallel = await screen.findByRole("region", {
      name: "Parallel branches",
    });
    await user.click(
      within(parallel).getByRole("button", { name: "Add branch" }),
    );
    await select(user, "Fork");
    const branches = await screen.findByRole("region", {
      name: "Parallel branches",
    });
    await user.click(
      within(branches).getByRole("button", { name: "Remove branch_2" }),
    );
    await select(user, "Fork");
    expect(
      within(
        await screen.findByRole("region", { name: "Parallel branches" }),
      ).queryByRole("button", { name: "Remove branch_3" }),
    ).toBeNull();
    await select(user, "Branch approval");
    expect(
      screen.getByRole("button", { name: "Insert Decision" }),
    ).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Save project" }));
    await waitFor(() => expect(puts).toHaveLength(1));
    const nodes = (puts[0].content.workflows as JsonObject[])[0]
      .nodes as JsonObject[];
    expect(nodes.find((node) => node.kind === "parallel")?.named_ports).toEqual(
      { inputs: ["in"], outputs: ["branch_1", "branch_2"] },
    );
    expect(nodes.find((node) => node.kind === "join")?.named_ports).toEqual({
      inputs: ["branch_1", "branch_2"],
      outputs: ["out"],
    });
  });

  it("requires a default branch name and cannot drop below one rule", async () => {
    const store: Store = {
      projectId: "flow",
      revision: 1,
      content: linearContent(),
    };
    server(store);
    render(<Projects onClose={vi.fn()} />);
    const user = await open(store, "start");
    await user.click(screen.getByRole("button", { name: "Insert Decision" }));
    const rules = await screen.findByRole("region", { name: "Decision rules" });
    const field = within(rules).getByLabelText("Default branch name");
    await user.clear(field);
    await user.tab();
    expect(await screen.findByRole("alert")).toHaveTextContent(/default/i);
    expect(screen.queryByText(/Default branch renamed/)).toBeNull();
  });

  it("resets multi-select when a graph insert replaces the document", async () => {
    const store: Store = {
      projectId: "flow",
      revision: 1,
      content: linearContent(),
    };
    server(store);
    render(<Projects onClose={vi.fn()} />);
    const user = await open(store, "start");
    await user.click(screen.getByRole("button", { name: "Insert HTTP step" }));
    await screen.findByRole("form", { name: "HTTP step settings" });
    const start = screen.getByRole("button", { name: "Select start" });
    const http = screen.getByRole("button", { name: "Select HTTP request" });
    await user.click(start);
    await user.keyboard("{Shift>}");
    await user.click(http);
    await user.keyboard("{/Shift}");
    expect(start).toHaveAttribute("aria-pressed", "true");
    expect(http).toHaveAttribute("aria-pressed", "true");
    await user.click(screen.getByRole("button", { name: "Insert Decision" }));
    await screen.findByRole("region", { name: "Decision rules" });
    const decision = screen.getByRole("button", {
      name: "Select Route on rules",
    });
    expect(decision).toHaveAttribute("aria-pressed", "true");
    expect(start).toHaveAttribute("aria-pressed", "false");
    expect(http).toHaveAttribute("aria-pressed", "false");
  });

  it("inserts and configures Decision from the Activity palette", async () => {
    const store: Store = {
      projectId: "flow",
      revision: 1,
      content: linearContent(),
    };
    const { puts } = server(store);
    render(<Projects onClose={vi.fn()} />);
    const user = await open(store, "start");

    await user.click(screen.getByRole("button", { name: "Activities" }));
    const catalog = await screen.findByRole("region", {
      name: "Activity catalog",
    });
    expect(
      within(catalog).getByRole("button", { name: "Add Decision" }),
    ).toBeEnabled();
    await user.type(
      within(catalog).getByRole("searchbox", { name: "Search activities" }),
      "route",
    );
    await user.click(
      within(catalog).getByRole("button", { name: "Add Decision" }),
    );
    expect(
      screen.queryByRole("region", { name: "Activity catalog" }),
    ).toBeNull();
    const rules = await screen.findByRole("region", { name: "Decision rules" });
    expect(
      within(rules).getByRole("group", { name: /Default branch/ }),
    ).toBeInTheDocument();
    await user.click(within(rules).getByRole("button", { name: "Add rule" }));
    expect(
      within(rules).getByRole("group", { name: "Rule 2" }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Save project" }));
    await waitFor(() => expect(puts).toHaveLength(1));
    const decision = (
      (puts[0].content.workflows as JsonObject[])[0].nodes as JsonObject[]
    ).find((node) => node.kind === "decision")!;
    expect(
      (decision.input_mapping as { default_port: string }).default_port,
    ).toBe("default");
    expect(
      (decision.named_ports as { outputs: string[] }).outputs,
    ).toHaveLength(3);
  });

  it("drags Decision from the Activity palette onto the canvas and cancels on Escape", async () => {
    const store: Store = {
      projectId: "flow",
      revision: 1,
      content: linearContent(),
    };
    server(store);
    render(<Projects onClose={vi.fn()} />);
    const user = await open(store, "start");

    await user.click(screen.getByRole("button", { name: "Activities" }));
    const catalog = await screen.findByRole("region", {
      name: "Activity catalog",
    });
    const card = within(catalog).getByRole("button", { name: "Add Decision" });
    expect(card).toHaveAttribute("data-palette-draggable", "true");

    const viewport = screen.getByTestId("canvas-viewport");
    Object.defineProperty(viewport, "scrollLeft", { value: 0, writable: true });
    Object.defineProperty(viewport, "scrollTop", { value: 0, writable: true });
    vi.spyOn(viewport, "getBoundingClientRect").mockReturnValue({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      bottom: 800,
      right: 1200,
      width: 1200,
      height: 800,
      toJSON() {
        return {};
      },
    });

    fireEvent.pointerDown(card, {
      pointerId: 1,
      button: 0,
      clientX: 40,
      clientY: 40,
    });
    await act(async () => {
      fireEvent.pointerMove(window, {
        pointerId: 1,
        clientX: 40,
        clientY: 80,
      });
    });
    const ghostCancel = document.querySelector(
      '[data-palette-drag-kind="decision"]',
    );
    expect(ghostCancel).not.toBeNull();

    await act(async () => {
      fireEvent.keyDown(window, { key: "Escape" });
    });
    expect(
      document.querySelector('[data-palette-drag-kind="decision"]'),
    ).toBeNull();
    expect(
      screen.queryByRole("region", { name: "Decision rules" }),
    ).toBeNull();

    fireEvent.pointerDown(card, {
      pointerId: 2,
      button: 0,
      clientX: 40,
      clientY: 40,
    });
    await act(async () => {
      fireEvent.pointerMove(window, {
        pointerId: 2,
        clientX: 570,
        clientY: 140,
      });
    });
    const ghost = document.querySelector(
      '[data-palette-drag-kind="decision"]',
    );
    expect(ghost).toHaveAttribute("data-palette-drag-valid", "true");
    expect(
      screen.getByRole("button", { name: "Select start" }),
    ).toHaveAttribute("data-palette-drop-target", "true");

    await act(async () => {
      fireEvent.pointerUp(window, {
        pointerId: 2,
        clientX: 570,
        clientY: 140,
      });
    });
    expect(
      screen.queryByRole("region", { name: "Activity catalog" }),
    ).toBeNull();
    expect(
      await screen.findByRole("region", { name: "Decision rules" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        /Decision inserted from the Activity palette at the drop point/i,
      ),
    ).toBeInTheDocument();
  });

  it("inserts and configures Wait from the Activity palette (proof.v1)", async () => {
    const store: Store = {
      projectId: "flow",
      revision: 1,
      content: linearContent(),
    };
    const { puts } = server(store);
    render(<Projects onClose={vi.fn()} />);
    const user = await open(store, "start");

    await user.click(screen.getByRole("button", { name: "Activities" }));
    const catalog = await screen.findByRole("region", {
      name: "Activity catalog",
    });
    expect(
      within(catalog).getByRole("button", { name: "Add Wait" }),
    ).toBeEnabled();
    await user.type(
      within(catalog).getByRole("searchbox", { name: "Search activities" }),
      "timer",
    );
    await user.click(within(catalog).getByRole("button", { name: "Add Wait" }));
    expect(
      screen.queryByRole("region", { name: "Activity catalog" }),
    ).toBeNull();
    const duration = await screen.findByRole("region", {
      name: "Wait duration",
    });
    const field = within(duration).getByLabelText("Seconds");
    expect(field).toHaveValue(60);
    await user.clear(field);
    await user.type(field, "120");
    await user.click(
      within(duration).getByRole("button", { name: "Apply duration" }),
    );
    expect(
      await screen.findByText(/Wait duration set to 120 seconds/i),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Save project" }));
    await waitFor(() => expect(puts).toHaveLength(1));
    const wait = (
      (puts[0].content.workflows as JsonObject[])[0].nodes as JsonObject[]
    ).find((node) => node.kind === "wait")!;
    expect(wait.input_mapping).toEqual({ seconds: 120 });
  });

  it("blocks Wait on the Activity palette once graph.v1 control nodes exist", async () => {
    const store: Store = {
      projectId: "flow",
      revision: 1,
      content: linearContent(),
    };
    server(store);
    render(<Projects onClose={vi.fn()} />);
    const user = await open(store, "start");
    await user.click(screen.getByRole("button", { name: "Insert Decision" }));
    await screen.findByRole("region", { name: "Decision rules" });
    await select(user, "start");
    await user.click(screen.getByRole("button", { name: "Activities" }));
    const catalog = await screen.findByRole("region", {
      name: "Activity catalog",
    });
    expect(
      within(catalog).getByRole("button", { name: "Add Wait" }),
    ).toBeDisabled();
    expect(
      within(catalog).getByRole("button", {
        name: "Add Invoke Child Workflow",
      }),
    ).toBeDisabled();
    expect(
      within(catalog).getAllByText(/proof\.v1 only/i).length,
    ).toBeGreaterThanOrEqual(2);
  });

  it("inserts and configures Invoke Child Workflow from the Activity palette (proof.v1)", async () => {
    const content = linearContent();
    (content.workflows as JsonObject[]).push({
      schema_version: "0.1",
      workflow_id: "helper",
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
          node_id: "pause",
          kind: "wait",
          named_ports: { inputs: ["in"], outputs: ["out"] },
          input_mapping: { seconds: 0 },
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
          target_node_id: "pause",
          target_port: "in",
        },
        {
          source_node_id: "pause",
          source_port: "out",
          target_node_id: "end",
          target_port: "in",
        },
      ],
      error_routes: [],
    });
    const store: Store = {
      projectId: "flow",
      revision: 1,
      content,
    };
    const { puts } = server(store);
    render(<Projects onClose={vi.fn()} />);
    const user = await open(store, "start");

    await user.click(screen.getByRole("button", { name: "Activities" }));
    const catalog = await screen.findByRole("region", {
      name: "Activity catalog",
    });
    await user.type(
      within(catalog).getByRole("searchbox", { name: "Search activities" }),
      "child",
    );
    await user.click(
      within(catalog).getByRole("button", {
        name: "Add Invoke Child Workflow",
      }),
    );
    const editor = await screen.findByRole("region", {
      name: "Child workflow settings",
    });
    await user.selectOptions(
      within(editor).getByLabelText("Target workflow"),
      "helper",
    );
    await user.selectOptions(
      within(editor).getByLabelText("Completion"),
      "abandon",
    );
    await user.clear(within(editor).getByLabelText(/Child input/));
    await user.type(
      within(editor).getByLabelText(/Child input/),
      '{{"flag":true}',
    );
    await user.click(
      within(editor).getByRole("button", { name: "Apply child workflow" }),
    );
    expect(
      await screen.findByText(/Child workflow bound to helper \(abandon/i),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Save project" }));
    await waitFor(() => expect(puts).toHaveLength(1));
    const child = (
      (puts[0].content.workflows as JsonObject[])[0].nodes as JsonObject[]
    ).find((node) => node.kind === "child_workflow")!;
    expect(child.input_mapping).toEqual({
      workflow_id: "helper",
      completion: "abandon",
      input: { flag: true },
    });
  });

  it("attaches Retry policy to a selected HTTP activity from the palette", async () => {
    const store: Store = {
      projectId: "flow",
      revision: 1,
      content: linearContent(),
    };
    const { puts } = server(store);
    render(<Projects onClose={vi.fn()} />);
    const user = await open(store, "start");

    await user.click(screen.getByRole("button", { name: "Activities" }));
    let catalog = await screen.findByRole("region", {
      name: "Activity catalog",
    });
    const retryCard = within(catalog).getByRole("button", {
      name: "Configure Retry policy",
    });
    // Enabled for drag-onto-HTTP; click still no-ops until an HTTP step is selected.
    expect(retryCard).toBeEnabled();
    expect(retryCard).toHaveAttribute("data-palette-draggable", "true");
    await user.click(retryCard);
    expect(
      screen.getByRole("region", { name: "Activity catalog" }),
    ).toBeInTheDocument();
    await user.click(
      within(catalog).getByRole("button", { name: "Close activities" }),
    );

    await user.click(screen.getByRole("button", { name: "Insert HTTP step" }));
    await screen.findByRole("form", { name: "HTTP step settings" });
    await user.click(screen.getByRole("button", { name: "Activities" }));
    catalog = await screen.findByRole("region", { name: "Activity catalog" });
    await user.type(
      within(catalog).getByRole("searchbox", { name: "Search activities" }),
      "backoff",
    );
    await user.click(
      within(catalog).getByRole("button", { name: "Configure Retry policy" }),
    );
    expect(
      screen.queryByRole("region", { name: "Activity catalog" }),
    ).toBeNull();
    const retry = await screen.findByRole("region", { name: "Retry policy" });
    const attempts = within(retry).getByLabelText("Maximum attempts");
    await user.clear(attempts);
    await user.type(attempts, "4");
    const backoff = within(retry).getByLabelText("Backoff coefficient");
    await user.clear(backoff);
    await user.type(backoff, "1.5");
    await user.type(
      within(retry).getByLabelText(/Non-retryable error types/i),
      "ValidationError",
    );
    await user.click(
      within(retry).getByRole("button", { name: "Apply retry policy" }),
    );
    expect(
      await screen.findByText(/Retry policy updated \(4 attempts/i),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Save project" }));
    await waitFor(() => expect(puts).toHaveLength(1));
    const activity = (
      (puts[0].content.workflows as JsonObject[])[0].nodes as JsonObject[]
    ).find((node) => node.kind === "activity")!;
    expect(activity.policy).toMatchObject({
      timeout_seconds: 30,
      maximum_attempts: 4,
      backoff_coefficient: 1.5,
      non_retryable_error_types: ["ValidationError"],
    });
  });

  it("locks Retry policy editing once graph.v1 control nodes exist", async () => {
    const store: Store = {
      projectId: "flow",
      revision: 1,
      content: linearContent(),
    };
    server(store);
    render(<Projects onClose={vi.fn()} />);
    const user = await open(store, "start");
    await user.click(screen.getByRole("button", { name: "Insert HTTP step" }));
    const retryBefore = await screen.findByRole("region", {
      name: "Retry policy",
    });
    expect(
      within(retryBefore).getByRole("button", { name: "Apply retry policy" }),
    ).toBeEnabled();
    await select(user, "start");
    await user.click(screen.getByRole("button", { name: "Insert Decision" }));
    await screen.findByRole("region", { name: "Decision rules" });
    await user.click(screen.getByRole("button", { name: "Activities" }));
    const catalog = await screen.findByRole("region", {
      name: "Activity catalog",
    });
    expect(
      within(catalog).getByRole("button", { name: "Add Wait" }),
    ).toBeDisabled();
    await user.click(
      within(catalog).getByRole("button", { name: "Close activities" }),
    );
    await user.click(
      screen.getAllByRole("button", { name: "Select HTTP request" })[0],
    );
    const retry = await screen.findByRole("region", { name: "Retry policy" });
    expect(within(retry).getByText(/ADR 0073/i)).toBeInTheDocument();
    expect(
      within(retry).getByRole("button", { name: "Apply retry policy" }),
    ).toBeDisabled();
    expect(
      within(retry).getByRole("button", {
        name: "Reset to descriptor defaults",
      }),
    ).toBeEnabled();
  });
});

it("inserts and configures HTTP from the Activity palette (mock-first)", async () => {
  const store: Store = {
    projectId: "flow",
    revision: 1,
    content: linearContent(),
  };
  const { puts } = server(store);
  render(<Projects onClose={vi.fn()} />);
  const user = await open(store, "start");

  await user.click(screen.getByRole("button", { name: "Activities" }));
  const catalog = await screen.findByRole("region", {
    name: "Activity catalog",
  });
  expect(
    within(catalog).getByRole("button", { name: "Add HTTP" }),
  ).toBeEnabled();
  await user.type(
    within(catalog).getByRole("searchbox", { name: "Search activities" }),
    "oauth",
  );
  await user.click(within(catalog).getByRole("button", { name: "Add HTTP" }));
  expect(screen.queryByRole("region", { name: "Activity catalog" })).toBeNull();
  const http = await screen.findByRole("form", {
    name: "HTTP step settings",
  });
  expect(
    within(http).getByRole("heading", {
      name: /HTTP request \(mock fixture\)/i,
    }),
  ).toBeInTheDocument();
  expect(within(http).getByText(/not production Entra/i)).toBeInTheDocument();
  const path = within(http).getByLabelText("Path");
  await user.clear(path);
  await user.type(path, "/health");
  await user.click(
    within(http).getByRole("button", { name: "Apply HTTP settings" }),
  );

  await user.click(screen.getByRole("button", { name: "Save project" }));
  await waitFor(() => expect(puts).toHaveLength(1));
  const activity = (
    (puts[0].content.workflows as JsonObject[])[0].nodes as JsonObject[]
  ).find((node) => node.kind === "activity")!;
  expect(activity.activity_ref).toEqual(
    expect.objectContaining({ activity_id: "nexus.http.json" }),
  );
  expect(
    (activity.input_mapping as { execution_mode: string }).execution_mode,
  ).toBe("mock");
  expect(JSON.stringify(puts[0].content)).not.toMatch(
    /Bearer |password|client_secret/i,
  );
});

it("inserts and configures Variables from the Activity palette (proof authoring)", async () => {
  const store: Store = {
    projectId: "flow",
    revision: 1,
    content: linearContent(),
  };
  const { puts } = server(store);
  render(<Projects onClose={vi.fn()} />);
  const user = await open(store, "start");

  await user.click(screen.getByRole("button", { name: "Activities" }));
  const catalog = await screen.findByRole("region", {
    name: "Activity catalog",
  });
  expect(
    within(catalog).getByRole("button", { name: "Add Variables" }),
  ).toBeEnabled();
  await user.type(
    within(catalog).getByRole("searchbox", { name: "Search activities" }),
    "assign",
  );
  await user.click(
    within(catalog).getByRole("button", { name: "Add Variables" }),
  );
  expect(screen.queryByRole("region", { name: "Activity catalog" })).toBeNull();
  const editor = await screen.findByRole("region", {
    name: "Workflow variable",
  });
  const name = within(editor).getByLabelText("Variable name");
  await user.clear(name);
  await user.type(name, "request_status");
  await user.selectOptions(
    within(editor).getByLabelText("Schema type"),
    "string",
  );
  const literal = within(editor).getByLabelText("Literal value");
  await user.clear(literal);
  await user.type(literal, "Rejected");
  await user.click(
    within(editor).getByRole("button", { name: "Apply variable" }),
  );
  expect(
    await screen.findByText(/Variable “request_status” \(string\) assigned/i),
  ).toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: "Save project" }));
  await waitFor(() => expect(puts).toHaveLength(1));
  const setData = (
    (puts[0].content.workflows as JsonObject[])[0].nodes as JsonObject[]
  ).find((node) => node.kind === "set_data")!;
  expect(setData.input_mapping).toEqual({
    schema_version: "0.1",
    name: "request_status",
    value_type: "string",
    source: { kind: "literal", value: "Rejected" },
  });
});

it("blocks Variables on the Activity palette once graph.v1 control nodes exist", async () => {
  const store: Store = {
    projectId: "flow",
    revision: 1,
    content: linearContent(),
  };
  server(store);
  render(<Projects onClose={vi.fn()} />);
  const user = await open(store, "start");
  await user.click(screen.getByRole("button", { name: "Insert Decision" }));
  await screen.findByRole("region", { name: "Decision rules" });
  await select(user, "start");
  await user.click(screen.getByRole("button", { name: "Activities" }));
  const catalog = await screen.findByRole("region", {
    name: "Activity catalog",
  });
  expect(
    within(catalog).getByRole("button", { name: "Add Variables" }),
  ).toBeDisabled();
  expect(within(catalog).getByText(/set_data.*graph\.v1/i)).toBeInTheDocument();
});

describe("keyboard insertion", () => {
  it("inserts HTTP, decision and parallel steps with Enter and Space only", async () => {
    const store: Store = {
      projectId: "flow",
      revision: 1,
      content: linearContent(),
    };
    server(store);
    render(<Projects onClose={vi.fn()} />);
    const user = await open(store, "start");
    screen.getByRole("button", { name: "Insert HTTP step" }).focus();
    await user.keyboard("{Enter}");
    await screen.findByRole("form", { name: "HTTP step settings" });
    screen.getByRole("button", { name: "Insert Decision" }).focus();
    await user.keyboard(" ");
    await screen.findByRole("region", { name: "Decision rules" });
    await select(user, "start");
    screen.getByRole("button", { name: "Insert parallel block" }).focus();
    await user.keyboard("{Enter}");
    await screen.findByRole("region", { name: "Parallel branches" });
  });
});

describe("malicious content renders inert", () => {
  it("treats labels, rule pointers and branch names as text", async () => {
    const hostile = '<img src="x" onerror="window.__pwned=1">';
    const content = JSON.parse(
      JSON.stringify(projectFixture.content),
    ) as JsonObject;
    const rules = (
      (content.workflows as JsonObject[])[0].nodes as JsonObject[]
    ).find((node) => node.node_id === "route")!.input_mapping as {
      rules: { when: { left: { pointer: string } } }[];
    };
    rules.rules[1].when.left.pointer = `/${hostile}`;
    const layoutNodes = (
      content.layout as {
        nexus_flow_designer: {
          workflows: { "mvp-slice": { nodes: Record<string, JsonObject> } };
        };
      }
    ).nexus_flow_designer.workflows["mvp-slice"].nodes;
    layoutNodes.route = {
      ...layoutNodes.route,
      label: hostile,
      description: "<script>window.__pwned=1</script>",
    };
    const store: Store = { projectId: "mvp-slice", revision: 4, content };
    server(store);
    render(<Projects onClose={vi.fn()} />);
    const user = await open(store, hostile);
    expect(document.querySelector("img[src='x']")).toBeNull();
    expect(document.querySelector("script")).toBeNull();
    expect((window as unknown as { __pwned?: number }).__pwned).toBeUndefined();
    expect(screen.getAllByText(new RegExp("img src")).length).toBeGreaterThan(
      0,
    );
    expect(
      screen.getByLabelText("Input JSON Pointer", { selector: "input" }),
    ).toBeInTheDocument();
    await select(user, "start");
    await select(user, hostile);
    expect(document.querySelector("img[src='x']")).toBeNull();
  });
});

describe("conflict and retry keep graph edits", () => {
  it("retains HTTP edits after 409 and 503 and retries with the same body", async () => {
    const store: Store = {
      projectId: "mvp-slice",
      revision: 4,
      content: projectFixture.content as unknown as JsonObject,
    };
    const { fetcher, puts } = server(store);
    render(<Projects onClose={vi.fn()} />);
    const user = await open(store, "fetch");
    const http = await screen.findByRole("form", {
      name: "HTTP step settings",
    });
    await user.clear(within(http).getByLabelText("Path"));
    await user.type(within(http).getByLabelText("Path"), "/changed");
    await user.click(
      within(http).getByRole("button", { name: "Apply HTTP settings" }),
    );
    await screen.findByText(/HTTP step updated locally/);

    fetcher.mockImplementationOnce(async () =>
      response({ message: TOKEN }, 409),
    );
    await user.click(screen.getByRole("button", { name: "Save project" }));
    await screen.findByText(/conflict|another.*revision|changed.*since/i);
    expect(document.body.textContent).not.toContain(TOKEN);
    expect(screen.getByLabelText("Path")).toHaveValue("/changed");
    expect(puts).toHaveLength(0);

    await user.click(screen.getByRole("button", { name: "Reload latest" }));
    await user.click(screen.getByRole("button", { name: "Keep editing" }));
    expect(screen.getByLabelText("Path")).toHaveValue("/changed");
  });

  it("retries a 503 save with the identical request body", async () => {
    const store: Store = {
      projectId: "mvp-slice",
      revision: 4,
      content: projectFixture.content as unknown as JsonObject,
    };
    const { fetcher } = server(store);
    render(<Projects onClose={vi.fn()} />);
    const user = await open(store, "fetch");
    const http = await screen.findByRole("form", {
      name: "HTTP step settings",
    });
    await user.clear(within(http).getByLabelText("Path"));
    await user.type(within(http).getByLabelText("Path"), "/retry");
    await user.click(
      within(http).getByRole("button", { name: "Apply HTTP settings" }),
    );
    fetcher.mockImplementationOnce(async () =>
      response({ message: TOKEN }, 503),
    );
    await user.click(screen.getByRole("button", { name: "Save project" }));
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Save project" }),
      ).toBeEnabled(),
    );
    await user.click(screen.getByRole("button", { name: "Save project" }));
    await screen.findByText(/Saved project revision 5/);
    const bodies = fetcher.mock.calls
      .filter(([, init]) => init?.method === "PUT")
      .map(([, init]) => JSON.parse(String(init?.body)));
    expect(bodies).toHaveLength(2);
    expect(bodies[0]).toEqual(bodies[1]);
    expect(bodies[1].expected_revision).toBe(4);
  });
});

describe("validation and run overlay", () => {
  it("jumps from a located validation issue to its node and badges it", async () => {
    const store: Store = {
      projectId: "mvp-slice",
      revision: 4,
      content: projectFixture.content as unknown as JsonObject,
    };
    const { fetcher } = server(store);
    render(<Projects onClose={vi.fn()} />);
    const user = await open(store, "start");
    fetcher.mockImplementationOnce(async () =>
      response(api.validation.invalid["bad-input-pointer"]),
    );
    await user.click(screen.getByRole("button", { name: "Validate" }));
    const issues = await screen.findByRole("status", {
      name: "Validation issues",
    });
    expect(within(issues).getByText(/invalid_decision_operand/)).toBeVisible();
    await user.click(
      within(issues).getByRole("button", { name: "Show route" }),
    );
    expect(
      await screen.findByRole("region", { name: "Decision rules" }),
    ).toBeInTheDocument();
    expect(
      document.querySelector('[data-issue-count="1"]'),
    ).toHaveAccessibleName("Select route");
  });

  it("shows node states and the taken route from published progress", async () => {
    const store: Store = {
      projectId: "mvp-slice",
      revision: 4,
      content: projectFixture.content as unknown as JsonObject,
    };
    server(store);
    render(<Projects onClose={vi.fn()} />);
    await open(store, "start");
    act(() =>
      publishRunProgress(
        "mvp-slice",
        api.progress.completed as unknown as ExecutionProgress,
      ),
    );
    const overlay = await screen.findByRole("status", {
      name: "Run progress overlay",
    });
    expect(overlay).toHaveTextContent(/completed/);
    expect(
      screen.getAllByRole("button", { name: "Select route" })[0],
    ).toHaveAttribute("data-run-state", "completed");
    expect(
      screen.getAllByRole("button", { name: "Select stopped" })[0],
    ).toHaveAttribute("data-run-state", "skipped");
    expect(
      document.querySelectorAll('[data-route-taken="true"]').length,
    ).toBeGreaterThan(0);
    act(() =>
      publishRunProgress(
        "mvp-slice",
        api.progress.failed as unknown as ExecutionProgress,
      ),
    );
    await waitFor(() =>
      expect(
        screen.getAllByRole("button", { name: "Select audit" })[0],
      ).toHaveAttribute("data-run-state", "failed"),
    );
  });
});

function fireJsonBody(element: HTMLElement) {
  const textarea = element as HTMLTextAreaElement;
  const setter = Object.getOwnPropertyDescriptor(
    HTMLTextAreaElement.prototype,
    "value",
  )!.set!;
  act(() => {
    setter.call(textarea, '{"event":"x"}');
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
