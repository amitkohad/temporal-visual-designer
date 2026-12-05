import { expect, test, type Page } from "@playwright/test";
import { templateList } from "../tests/project-fixtures";

// Fake-HTTP browser acceptance for the graph.v1 Designer path. These routes are not evidence of
// a real backend, Entra sign-in or Temporal execution.
const TOKEN = "browser-only-graph-token";
const API = "**/api/v1/organizations/acme/environments/dev/**";
const digest = `sha256:${"c".repeat(64)}`;

test.use({
  viewport: { width: 1360, height: 900 },
  video: { mode: "on", size: { width: 1360, height: 900 } },
});

type WireNode = { node_id: string; kind: string };

function initialContent() {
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

async function addCursor(page: Page) {
  await page.addInitScript(() => {
    window.addEventListener("DOMContentLoaded", () => {
      const dot = document.createElement("div");
      dot.setAttribute("aria-hidden", "true");
      dot.style.cssText =
        "position:fixed;z-index:2147483647;pointer-events:none;width:18px;height:18px;border-radius:50%;background:rgba(220,38,38,.75);border:2px solid #fff;transform:translate(-50%,-50%);left:-40px;top:-40px";
      document.body.appendChild(dot);
      window.addEventListener(
        "mousemove",
        (event) => {
          dot.style.left = `${event.clientX}px`;
          dot.style.top = `${event.clientY}px`;
        },
        true,
      );
    });
  });
}

async function click(page: Page, locator: ReturnType<Page["getByRole"]>) {
  await locator.hover();
  await locator.click();
}

test("author graph, validate, publish, activate graph.v1, start and watch progress", async ({
  page,
}) => {
  await addCursor(page);
  const store = { revision: 1, content: initialContent() as any };
  const writes: any[] = [];
  const activations: any[] = [];
  const publishes: any[] = [];
  const taskUrls: string[] = [];
  let progressPolls = 0;
  let executionNodes: WireNode[] = [];

  await page.route(API, async (route) => {
    const request = route.request();
    const url = request.url();
    const method = request.method();
    expect(request.headers().authorization).toBe(`Bearer ${TOKEN}`);
    if (url.includes("/tasks")) {
      taskUrls.push(url);
      await route.fulfill({ json: { items: [], next_cursor: null } });
      return;
    }
    if (url.includes("/project-templates"))
      return route.fulfill({ json: templateList() });
    if (url.includes("/mock-fixtures"))
      return route.fulfill({
        json: {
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
        },
      });
    if (url.endsWith("/validation")) return route.fulfill({ json: [] });
    if (url.includes("/projects?"))
      return route.fulfill({
        json: [
          {
            scope: { organization_id: "acme", environment_id: "dev" },
            project_id: "flow",
            name: "Graph flow",
            head_revision: store.revision,
          },
        ],
      });
    if (method === "PUT" && url.endsWith("/projects/flow")) {
      const body = request.postDataJSON();
      writes.push(body);
      store.revision += 1;
      store.content = body.content;
      return route.fulfill({ json: revisionOf(store) });
    }
    if (method === "GET" && url.endsWith("/projects/flow"))
      return route.fulfill({ json: revisionOf(store) });
    if (method === "GET" && url.endsWith("/activation"))
      return route.fulfill({ json: { revision: 0, release_id: null } });
    if (method === "POST" && url.endsWith("/releases")) {
      publishes.push(request.postDataJSON());
      return route.fulfill({
        status: 201,
        json: {
          project_id: "flow",
          release_id: "rel-e2e",
          source_revision: store.revision,
          checksum: digest,
        },
      });
    }
    if (method === "POST" && url.endsWith("/activation")) {
      const body = request.postDataJSON();
      activations.push(body);
      return route.fulfill({
        json: {
          revision: 1,
          release_id: "rel-e2e",
          project_id: "flow",
          operation_id: body.operation_id,
          previous_release_id: null,
          runtime_version: body.runtime_version,
          configuration_revision: body.configuration_revision,
          checksum: digest,
          actor_id: "alice",
          created_at: "2026-11-14T11:00:00+00:00",
        },
      });
    }
    if (method === "POST" && url.endsWith("/executions")) {
      executionNodes = store.content.workflows[0].nodes;
      return route.fulfill({
        status: 202,
        json: {
          execution_id: "nf-e2e",
          release_id: "rel-e2e",
          configuration_revision: "local-v1",
          state: "accepted",
        },
      });
    }
    if (method === "GET" && url.endsWith("/executions/nf-e2e/progress")) {
      progressPolls += 1;
      const ids = executionNodes.map((node) => node.node_id).sort();
      const finished = progressPolls >= 3;
      return route.fulfill({
        json: {
          execution_id: "nf-e2e",
          release_id: "rel-e2e",
          definition_digest: digest,
          runtime_version: "graph.v1",
          run_state: finished ? "completed" : "running",
          revision: progressPolls,
          nodes: ids.map((id, index) => {
            const node = executionNodes.find((item) => item.node_id === id)!;
            const done = finished || index < ids.length / 2;
            return {
              node_id: id,
              state: done ? "completed" : index === 0 ? "running" : "pending",
              branch_path: [],
              route_port: done && node.kind === "decision" ? "default" : null,
              skip_reason: null,
            };
          }),
        },
      });
    }
    if (method === "GET" && url.includes("/executions/nf-e2e"))
      return route.fulfill({
        json: {
          release_id: "rel-e2e",
          definition_digest: digest,
          runtime_version: "graph.v1",
          node_id: "start",
          state: progressPolls >= 3 ? "completed" : "running",
          revision: progressPolls,
          completed_nodes: ["start"],
        },
      });
    return route.fulfill({ status: 404, json: { code: "not_found" } });
  });

  await page.goto("/");
  await click(
    page,
    page.getByRole("button", { name: "Projects", exact: true }),
  );
  await page.getByLabel("Organization ID", { exact: true }).fill("acme");
  await page.getByLabel("Environment ID", { exact: true }).fill("dev");
  await page.getByLabel("Access token", { exact: true }).fill(TOKEN);
  await click(page, page.getByRole("button", { name: "Connect", exact: true }));
  await click(
    page,
    page.getByRole("button", { name: "Open flow", exact: true }),
  );
  await click(
    page,
    page.getByRole("button", { name: "Select start", exact: true }).first(),
  );

  await click(
    page,
    page.getByRole("button", { name: "Insert parallel block", exact: true }),
  );
  await expect(
    page.getByRole("region", { name: "Parallel branches" }),
  ).toBeVisible();
  await click(
    page,
    page.getByRole("button", { name: "Select Join", exact: true }).first(),
  );
  await click(
    page,
    page.getByRole("button", { name: "Insert HTTP step", exact: true }),
  );

  const http = page.getByRole("form", { name: "HTTP step settings" });
  await expect(http).toBeVisible();
  await expect(http.getByRole("option", { name: /hr-api/ })).toBeAttached();
  await http.getByLabel("Known connection revisions").selectOption({
    label: await http.getByRole("option", { name: /hr-api/ }).innerText(),
  });
  await http.getByLabel("Fixture digest").fill(digest);
  await http.getByLabel("Path").fill("/employees/status");
  await click(
    page,
    http.getByRole("button", { name: "Apply HTTP settings", exact: true }),
  );
  await expect(page.getByText(/HTTP step updated locally/)).toBeVisible();

  await click(
    page,
    page.getByRole("button", { name: "Activities", exact: true }),
  );
  const catalog = page.getByRole("region", { name: "Activity catalog" });
  await expect(catalog).toBeVisible();
  await catalog.getByLabel("Search activities").fill("decision");
  await click(
    page,
    catalog.getByRole("button", { name: "Add Decision", exact: true }),
  );
  const rules = page.getByRole("region", { name: "Decision rules" });
  await expect(rules).toBeVisible();
  await expect(
    rules.getByRole("group", { name: /Default branch \(required\)/ }),
  ).toBeVisible();
  await click(page, rules.getByRole("button", { name: "Add rule" }));
  await expect(rules.getByRole("group", { name: "Rule 2" })).toBeVisible();

  await click(page, page.getByRole("button", { name: "Save project" }));
  await expect(page.getByText("Saved project revision 2.")).toBeVisible();
  expect(writes).toHaveLength(1);
  const saved = writes[0].content;
  const nodes = saved.workflows[0].nodes as (WireNode & {
    input_mapping: any;
    named_ports: any;
  })[];
  expect(nodes.map((node) => node.kind).sort()).toEqual(
    [
      "activity",
      "activity",
      "approval",
      "decision",
      "end",
      "join",
      "parallel",
      "start",
    ].sort(),
  );
  expect(saved.activity_refs).toEqual([
    expect.objectContaining({ activity_id: "nexus.http.json" }),
  ]);
  const decision = nodes.find((node) => node.kind === "decision")!;
  expect(decision.named_ports.outputs).toEqual(["match", "rule_2", "default"]);
  expect(decision.input_mapping.default_port).toBe("default");

  await click(page, page.getByRole("button", { name: "Validate" }));
  await expect(page.getByText(/Validation passed/)).toBeVisible();

  await click(
    page,
    page.getByRole("button", { name: "Publish release", exact: true }),
  );
  await expect(page.getByText("rel-e2e").first()).toBeVisible();
  expect(publishes).toHaveLength(1);
  await click(
    page,
    page.getByRole("button", { name: "Activate", exact: true }),
  );
  await expect(page.getByText("Release activated.")).toBeVisible();
  expect(activations).toHaveLength(1);
  expect(activations[0].runtime_version).toBe("graph.v1");

  await click(
    page,
    page.getByRole("button", { name: "Start execution", exact: true }),
  );
  await expect(
    page.getByRole("status", { name: "Run progress overlay" }),
  ).toBeVisible();
  await expect(
    page.getByRole("status", { name: "Run progress overlay" }),
  ).toContainText("completed");
  await expect(
    page.locator("[data-run-state='completed']").first(),
  ).toBeVisible();
  await expect(page.locator("[data-route-taken='true']").first()).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);

  await click(
    page,
    page.getByRole("button", { name: "Open tasks for this run", exact: true }),
  );
  await expect
    .poll(() => taskUrls.some((url) => url.includes("nf-e2e")))
    .toBe(true);

  expect(
    await page.evaluate(() =>
      JSON.stringify({ ...localStorage, ...sessionStorage }),
    ),
  ).not.toContain(TOKEN);
});

test("malicious labels and rule values stay inert in the browser", async ({
  page,
}) => {
  const hostile = '<img src=x onerror="window.__pwned=1">';
  const content = initialContent() as any;
  content.layout = {
    nexus_flow_designer: {
      schema_version: "0.1",
      workflows: {
        flow: {
          nodes: {
            start: { label: hostile, description: hostile, x: 400, y: 90 },
            end: { label: "Done", description: "", x: 400, y: 400 },
          },
        },
      },
    },
  };
  const store = { revision: 1, content };
  await page.route(API, async (route) => {
    const url = route.request().url();
    if (url.includes("/project-templates"))
      return route.fulfill({ json: templateList() });
    if (url.includes("/projects?"))
      return route.fulfill({
        json: [
          {
            scope: { organization_id: "acme", environment_id: "dev" },
            project_id: "flow",
            name: hostile,
            head_revision: 1,
          },
        ],
      });
    if (url.includes("/activation"))
      return route.fulfill({ json: { revision: 0, release_id: null } });
    return route.fulfill({ json: revisionOf(store) });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Projects", exact: true }).click();
  await page.getByLabel("Organization ID", { exact: true }).fill("acme");
  await page.getByLabel("Environment ID", { exact: true }).fill("dev");
  await page.getByLabel("Access token", { exact: true }).fill(TOKEN);
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await page.getByRole("button", { name: /^Open flow/ }).click();
  await expect(
    page.getByRole("button", { name: `Select ${hostile}` }).first(),
  ).toBeVisible();
  expect(await page.locator("img[src='x']").count()).toBe(0);
  expect(await page.evaluate(() => (window as any).__pwned)).toBeUndefined();
});

test("inserts and configures Invoke Child Workflow from the Activity palette on proof.v1", async ({
  page,
}) => {
  // proof.v1 path only — graph.v1 rejects child_workflow (ADR 0073). Fake HTTP, not Temporal.
  await addCursor(page);
  const content = initialContent() as any;
  content.workflows.push({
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
  const store = { revision: 1, content };
  const writes: any[] = [];
  await page.route(API, async (route) => {
    const request = route.request();
    const url = request.url();
    const method = request.method();
    if (url.includes("/project-templates"))
      return route.fulfill({ json: templateList() });
    if (url.includes("/mock-fixtures"))
      return route.fulfill({
        json: {
          items: [],
          next_after_connection_id: null,
          next_after_connection_revision: null,
        },
      });
    if (url.endsWith("/validation")) return route.fulfill({ json: [] });
    if (url.includes("/projects?"))
      return route.fulfill({
        json: [
          {
            scope: { organization_id: "acme", environment_id: "dev" },
            project_id: "flow",
            name: "Child workflow palette",
            head_revision: store.revision,
          },
        ],
      });
    if (method === "PUT" && url.endsWith("/projects/flow")) {
      const body = request.postDataJSON();
      writes.push(body);
      store.revision += 1;
      store.content = body.content;
      return route.fulfill({ json: revisionOf(store) });
    }
    if (method === "GET" && url.endsWith("/projects/flow"))
      return route.fulfill({ json: revisionOf(store) });
    if (method === "GET" && url.endsWith("/activation"))
      return route.fulfill({ json: { revision: 0, release_id: null } });
    return route.fulfill({ status: 404, json: { code: "not_found" } });
  });

  await page.goto("/");
  await click(
    page,
    page.getByRole("button", { name: "Projects", exact: true }),
  );
  await page.getByLabel("Organization ID", { exact: true }).fill("acme");
  await page.getByLabel("Environment ID", { exact: true }).fill("dev");
  await page.getByLabel("Access token", { exact: true }).fill(TOKEN);
  await click(page, page.getByRole("button", { name: "Connect", exact: true }));
  await click(
    page,
    page.getByRole("button", { name: "Open flow", exact: true }),
  );
  await click(
    page,
    page.getByRole("button", { name: "Select start", exact: true }).first(),
  );
  await click(
    page,
    page.getByRole("button", { name: "Activities", exact: true }),
  );
  const catalog = page.getByRole("region", { name: "Activity catalog" });
  await catalog.getByLabel("Search activities").fill("child");
  await click(
    page,
    catalog.getByRole("button", {
      name: "Add Invoke Child Workflow",
      exact: true,
    }),
  );
  const editor = page.getByRole("region", { name: "Child workflow settings" });
  await expect(editor).toBeVisible();
  await editor.getByLabel("Target workflow").selectOption("helper");
  await editor.getByLabel("Completion").selectOption("await");
  await editor.getByLabel(/Child input/).fill('{"flag":true}');
  await click(
    page,
    editor.getByRole("button", { name: "Apply child workflow", exact: true }),
  );
  await expect(
    page.getByText(/Child workflow bound to helper \(await/),
  ).toBeVisible();
  await click(page, page.getByRole("button", { name: "Save project" }));
  await expect(page.getByText("Saved project revision 2.")).toBeVisible();
  expect(writes).toHaveLength(1);
  const child = (writes[0].content.workflows[0].nodes as WireNode[]).find(
    (node) => node.kind === "child_workflow",
  ) as WireNode & {
    input_mapping: {
      workflow_id: string;
      completion: string;
      input: { flag: boolean };
    };
  };
  expect(child.input_mapping).toEqual({
    workflow_id: "helper",
    completion: "await",
    input: { flag: true },
  });
});

test("inserts and configures Wait from the Activity palette on proof.v1", async ({
  page,
}) => {
  // proof.v1 path only — graph.v1 rejects wait (ADR 0073). Fake HTTP, not Temporal.
  await addCursor(page);
  const store = { revision: 1, content: initialContent() as any };
  const writes: any[] = [];
  await page.route(API, async (route) => {
    const request = route.request();
    const url = request.url();
    const method = request.method();
    if (url.includes("/project-templates"))
      return route.fulfill({ json: templateList() });
    if (url.includes("/mock-fixtures"))
      return route.fulfill({
        json: {
          items: [],
          next_after_connection_id: null,
          next_after_connection_revision: null,
        },
      });
    if (url.endsWith("/validation")) return route.fulfill({ json: [] });
    if (url.includes("/projects?"))
      return route.fulfill({
        json: [
          {
            scope: { organization_id: "acme", environment_id: "dev" },
            project_id: "flow",
            name: "Wait palette",
            head_revision: store.revision,
          },
        ],
      });
    if (method === "PUT" && url.endsWith("/projects/flow")) {
      const body = request.postDataJSON();
      writes.push(body);
      store.revision += 1;
      store.content = body.content;
      return route.fulfill({ json: revisionOf(store) });
    }
    if (method === "GET" && url.endsWith("/projects/flow"))
      return route.fulfill({ json: revisionOf(store) });
    if (method === "GET" && url.endsWith("/activation"))
      return route.fulfill({ json: { revision: 0, release_id: null } });
    return route.fulfill({ status: 404, json: { code: "not_found" } });
  });

  await page.goto("/");
  await click(
    page,
    page.getByRole("button", { name: "Projects", exact: true }),
  );
  await page.getByLabel("Organization ID", { exact: true }).fill("acme");
  await page.getByLabel("Environment ID", { exact: true }).fill("dev");
  await page.getByLabel("Access token", { exact: true }).fill(TOKEN);
  await click(page, page.getByRole("button", { name: "Connect", exact: true }));
  await click(
    page,
    page.getByRole("button", { name: "Open flow", exact: true }),
  );
  await click(
    page,
    page.getByRole("button", { name: "Select start", exact: true }).first(),
  );
  await click(
    page,
    page.getByRole("button", { name: "Activities", exact: true }),
  );
  const catalog = page.getByRole("region", { name: "Activity catalog" });
  await catalog.getByLabel("Search activities").fill("timer");
  await click(
    page,
    catalog.getByRole("button", { name: "Add Wait", exact: true }),
  );
  const duration = page.getByRole("region", { name: "Wait duration" });
  await expect(duration).toBeVisible();
  await duration.getByLabel("Seconds").fill("90");
  await click(
    page,
    duration.getByRole("button", { name: "Apply duration", exact: true }),
  );
  await expect(page.getByText(/Wait duration set to 90 seconds/)).toBeVisible();
  await click(page, page.getByRole("button", { name: "Save project" }));
  await expect(page.getByText("Saved project revision 2.")).toBeVisible();
  expect(writes).toHaveLength(1);
  const wait = (writes[0].content.workflows[0].nodes as WireNode[]).find(
    (node) => node.kind === "wait",
  ) as WireNode & { input_mapping: { seconds: number } };
  expect(wait.input_mapping.seconds).toBe(90);
});

test("attaches Retry policy to an HTTP activity from the Activity palette", async ({
  page,
}) => {
  // Configure/attach pattern on proof.v1 HTTP activity Node.policy. Fake HTTP only.
  await addCursor(page);
  const store = { revision: 1, content: initialContent() as any };
  const writes: any[] = [];
  await page.route(API, async (route) => {
    const request = route.request();
    const url = request.url();
    const method = request.method();
    if (url.includes("/project-templates"))
      return route.fulfill({ json: templateList() });
    if (url.includes("/mock-fixtures"))
      return route.fulfill({
        json: {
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
        },
      });
    if (url.endsWith("/validation")) return route.fulfill({ json: [] });
    if (url.includes("/projects?"))
      return route.fulfill({
        json: [
          {
            scope: { organization_id: "acme", environment_id: "dev" },
            project_id: "flow",
            name: "Retry palette",
            head_revision: store.revision,
          },
        ],
      });
    if (method === "PUT" && url.endsWith("/projects/flow")) {
      const body = request.postDataJSON();
      writes.push(body);
      store.revision += 1;
      store.content = body.content;
      return route.fulfill({ json: revisionOf(store) });
    }
    if (method === "GET" && url.endsWith("/projects/flow"))
      return route.fulfill({ json: revisionOf(store) });
    if (method === "GET" && url.endsWith("/activation"))
      return route.fulfill({ json: { revision: 0, release_id: null } });
    return route.fulfill({ status: 404, json: { code: "not_found" } });
  });

  await page.goto("/");
  await click(
    page,
    page.getByRole("button", { name: "Projects", exact: true }),
  );
  await page.getByLabel("Organization ID", { exact: true }).fill("acme");
  await page.getByLabel("Environment ID", { exact: true }).fill("dev");
  await page.getByLabel("Access token", { exact: true }).fill(TOKEN);
  await click(page, page.getByRole("button", { name: "Connect", exact: true }));
  await click(
    page,
    page.getByRole("button", { name: "Open flow", exact: true }),
  );
  await click(
    page,
    page.getByRole("button", { name: "Select start", exact: true }).first(),
  );
  await click(
    page,
    page.getByRole("button", { name: "Insert HTTP step", exact: true }),
  );
  await expect(
    page.getByRole("region", { name: "Retry policy" }),
  ).toBeVisible();
  await click(
    page,
    page.getByRole("button", { name: "Activities", exact: true }),
  );
  const catalog = page.getByRole("region", { name: "Activity catalog" });
  await catalog.getByLabel("Search activities").fill("backoff");
  await click(
    page,
    catalog.getByRole("button", {
      name: "Configure Retry policy",
      exact: true,
    }),
  );
  const retry = page.getByRole("region", { name: "Retry policy" });
  await retry.getByLabel("Maximum attempts").fill("3");
  await retry.getByLabel("Backoff coefficient").fill("1.5");
  await retry
    .getByLabel(/Non-retryable error types/)
    .fill("ValidationError");
  await click(
    page,
    retry.getByRole("button", { name: "Apply retry policy", exact: true }),
  );
  await expect(page.getByText(/Retry policy updated \(3 attempts/)).toBeVisible();
  await click(page, page.getByRole("button", { name: "Save project" }));
  await expect(page.getByText("Saved project revision 2.")).toBeVisible();
  expect(writes).toHaveLength(1);
  const activity = (writes[0].content.workflows[0].nodes as WireNode[]).find(
    (node) => node.kind === "activity",
  ) as WireNode & {
    policy: {
      maximum_attempts: number;
      backoff_coefficient: number;
      non_retryable_error_types: string[];
    };
  };
  expect(activity.policy.maximum_attempts).toBe(3);
  expect(activity.policy.backoff_coefficient).toBe(1.5);
  expect(activity.policy.non_retryable_error_types).toEqual([
    "ValidationError",
  ]);
});

function revisionOf(store: { revision: number; content: unknown }) {
  return {
    project_id: "flow",
    revision: store.revision,
    parent_revision: store.revision === 1 ? null : store.revision - 1,
    summary: "stored",
    author_id: "author-oid",
    created_at: "2026-11-10T09:00:00Z",
    content: store.content,
  };
}
