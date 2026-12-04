import { readFileSync } from "node:fs";
import { expect, test, type Locator, type Page } from "@playwright/test";

// Fake-HTTP browser acceptance for the graph.v1 debugger (DB-T03b). The routes below replay the
// golden mvp-slice debug fixtures; they are not evidence of a real backend, Entra sign-in or
// Temporal execution.
const fixture = (name: string) =>
  JSON.parse(
    readFileSync(
      new URL(
        `../../nexusflow/tests/fixtures/mvp_slice/${name}`,
        import.meta.url,
      ),
      "utf-8",
    ),
  );
const api = fixture("api_responses.json");
const golden = fixture("expected_debug_events.json");

const TOKEN = "browser-only-debug-token";
const API = "**/api/v1/organizations/local-demo/environments/dev/**";
const session = api.debug_status.session;
const SID = session.session_id as string;
const empty = {
  order: "node_id_ascending",
  next_node_id: "",
  queued: [],
  in_flight: [],
};
const all = [
  "approve",
  "audit",
  "done",
  "fetch",
  "fork",
  "join",
  "route",
  "start",
];

type Stage = {
  node: string;
  state: string;
  completed: string[];
  sequence: number;
  frontier: Record<string, unknown>;
};

// One entry per runtime revision: where the serialized frontier stops after each command.
const STAGES: Stage[] = [
  stage("fetch", "paused", ["start"], 3),
  stage("route", "paused", ["fetch", "start"], 7),
  stage("approve", "paused", ["fetch", "fork", "route", "start"], 15),
  stage("audit", "paused", ["fetch", "fork", "route", "start"], 20),
  {
    node: "approve",
    state: "waiting_approval",
    completed: ["audit", "fetch", "fork", "route", "start"],
    sequence: 23,
    frontier: { ...empty, next_node_id: "approve", in_flight: ["approve"] },
  },
  {
    node: "done",
    state: "completed",
    completed: all,
    sequence: 31,
    frontier: empty,
  },
];

function stage(
  node: string,
  state: string,
  completed: string[],
  sequence: number,
): Stage {
  return {
    node,
    state,
    completed,
    sequence,
    frontier: golden.frontier_at_pause[sequence],
  };
}

test.use({
  viewport: { width: 1360, height: 900 },
  video: { mode: "on", size: { width: 1360, height: 900 } },
});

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

// Pauses keep the recorded walkthrough readable; assertions never depend on them.
async function click(locator: Locator) {
  await locator.hover();
  await locator.page().waitForTimeout(250);
  await locator.click();
  await locator.page().waitForTimeout(700);
}

test("step a graph.v1 fork/join and decision, inspect route and variables", async ({
  page,
}) => {
  await addCursor(page);
  let revision = 0;
  const starts: any[] = [];
  const commands: any[] = [];

  const snapshot = () => ({
    ...api.debug_status.snapshot,
    node_id: STAGES[revision].node,
    state: STAGES[revision].state,
    revision,
    completed_nodes: STAGES[revision].completed,
  });

  await page.route(API, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();
    expect(request.headers().authorization).toBe(`Bearer ${TOKEN}`);
    const sessionPath = `/projects/mvp-slice/debug-sessions/${SID}`;
    if (path.endsWith("/projects") && method === "GET")
      return route.fulfill({
        json: [
          {
            scope: { organization_id: "local-demo", environment_id: "dev" },
            project_id: "mvp-slice",
            name: "MVP slice",
            head_revision: 1,
          },
        ],
      });
    if (path.endsWith("/projects/mvp-slice/debug-sessions")) {
      if (method === "POST") {
        starts.push(request.postDataJSON());
        return route.fulfill({ status: 201, json: session });
      }
      return route.fulfill({ json: { items: [session], next_cursor: null } });
    }
    if (path.endsWith(sessionPath))
      return route.fulfill({
        json: {
          session,
          snapshot: snapshot(),
          frontier: STAGES[revision].frontier,
        },
      });
    if (path.endsWith(`${sessionPath}/reconnect`)) {
      const latest = STAGES[revision].sequence;
      return route.fulfill({
        json: {
          session_id: SID,
          snapshot: snapshot(),
          breakpoints: [],
          earliest_sequence: 1,
          latest_sequence: latest,
          next_after: latest,
          frontier: STAGES[revision].frontier,
        },
      });
    }
    if (path.endsWith(`${sessionPath}/events`)) {
      const after = Number(url.searchParams.get("after"));
      const limit = Number(url.searchParams.get("limit"));
      const latest = STAGES[revision].sequence;
      const events = golden.events
        .filter(
          (event: any) => event.sequence > after && event.sequence <= latest,
        )
        .slice(0, limit);
      const nextAfter = events.length
        ? events[events.length - 1].sequence
        : after;
      return route.fulfill({
        json: {
          session_id: SID,
          events,
          earliest_sequence: 1,
          latest_sequence: latest,
          next_after: nextAfter,
          has_more: nextAfter < latest,
          gap: false,
        },
      });
    }
    if (path.endsWith(`${sessionPath}/commands`) && method === "POST") {
      const body = request.postDataJSON();
      commands.push(body);
      const current = STAGES[revision];
      if (
        current.state !== "paused" ||
        body.node_id !== current.frontier.next_node_id ||
        body.expected_revision !== revision
      )
        return route.fulfill({ status: 409, json: { detail: "conflict" } });
      revision += 1;
      return route.fulfill({ json: { command_id: body.command_id, revision } });
    }
    if (path.endsWith(`${sessionPath}/steps/route/route`))
      return route.fulfill({ json: api.route_inspection });
    if (path.endsWith(`${sessionPath}/steps/fetch/output`))
      return route.fulfill({ json: api.step_output_fetch });
    if (path.endsWith(`${sessionPath}/inputs`))
      return route.fulfill({
        json: {
          session_id: SID,
          workflow_id: "mvp-slice",
          source_revision: 1,
          definition_digest: session.definition_digest,
          values: {},
          redacted_paths: ["/amount"],
          truncated: false,
        },
      });
    return route.fulfill({ status: 404, json: { detail: "not found" } });
  });

  await page.goto("/");
  await click(page.getByRole("button", { name: "Debugger", exact: true }));
  await page.getByLabel("Organization").fill("local-demo");
  await page.getByLabel("Environment").fill("dev");
  await page.getByLabel("Access token").fill(TOKEN);
  await click(page.getByRole("button", { name: "Connect", exact: true }));
  await expect(page.getByText(/Connected\. 1 project available/)).toBeVisible();

  await page.getByLabel("Workflow ID").fill("mvp-slice");
  await page.getByLabel("Workflow input JSON").fill('{"amount": 2500}');
  const runtime = page.getByLabel("Interpreter (runtime version)");
  await runtime.hover();
  await runtime.selectOption("graph.v1");
  await click(page.getByRole("button", { name: "Start debug session" }));
  await expect(
    page.getByText(/Started debug session debug-mvp-1/),
  ).toBeVisible();
  expect(starts[0]).toMatchObject({
    runtime_version: "graph.v1",
    workflow_id: "mvp-slice",
    input: { amount: 2500 },
  });

  const controls = page.getByLabel("Runtime controls");
  const frontier = controls.getByLabel("Serialized frontier");
  const stepOver = controls.getByRole("button", { name: "Step over" });
  await expect(frontier).toContainText(
    "next fetch · queued fetch · in flight none",
  );

  await click(stepOver);
  await expect(frontier).toContainText("next route · queued route");
  await click(stepOver);
  await expect(frontier).toContainText(
    "next approve · queued approve, audit · in flight none",
  );
  await expect(
    controls.getByText(/decision_routed · running · route · port review/),
  ).toBeVisible();
  await expect(
    controls.getByText(/fork_started · running · fork/),
  ).toBeVisible();

  await click(stepOver);
  await expect(frontier).toContainText(
    "next audit · queued audit · in flight approve",
  );
  await expect(
    controls.getByRole("button", { name: /approve.*in flight/ }),
  ).toBeVisible();
  await click(stepOver);
  await expect(controls.getByText(/Runtime waiting_approval at/)).toBeVisible();
  await expect(frontier).toContainText("queued none · in flight approve");

  // The approval is decided out of band (Tasks); the run then joins and completes.
  revision = 5;
  await click(controls.getByRole("button", { name: "Reconnect baseline" }));
  await expect(controls.getByText(/Runtime completed at/)).toBeVisible();
  await expect(
    controls.getByText(/join_completed · running · join/),
  ).toBeVisible();
  await expect(controls.getByText(/#31 completed · completed/)).toBeVisible();

  const inspector = page.getByLabel("Variable inspector");
  await inspector.getByLabel("Selected node").fill("route");
  await click(inspector.getByRole("button", { name: "Decision route" }));
  await expect(inspector.getByLabel("Decision route")).toContainText(
    "Took port review (matched rule 2, index 1)",
  );
  await inspector.getByLabel("Selected node").fill("fetch");
  await click(inspector.getByRole("button", { name: "Step output" }));
  await expect(inspector.getByText(/"status_code": 200/)).toBeVisible();
  await expect(inspector.getByText(/"execution_mode": "mock"/)).toBeVisible();
  await click(inspector.getByRole("button", { name: "Workflow inputs" }));
  await expect(inspector.getByText(/Redacted paths: \/amount/)).toBeVisible();

  expect(
    commands.map((command) => [command.node_id, command.expected_revision]),
  ).toEqual([
    ["fetch", 0],
    ["route", 1],
    ["approve", 2],
    ["audit", 3],
  ]);
  await page.waitForTimeout(1500);
});
