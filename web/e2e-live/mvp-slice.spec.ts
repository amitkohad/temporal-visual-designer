import { expect, test, type Page } from "@playwright/test";
import { addCursor, api, click, oidOf, stack } from "./support";

// NF-T016d: the MVP slice from the visual canvas against the real local launcher
// (`nexusflow-local serve --ui`), a real Temporal dev server and worker, real SQLite stores and the
// real persistent mock fixtures. Dev-mode local-demo token and mock connector only; no Entra, no
// production identity and no UX or accessibility sign-off.
test.use({ video: { mode: "on", size: { width: 1360, height: 900 } } });

const PROJECT = `ui-slice-${Date.now().toString(36)}`;
const AMOUNT = 2500;

test("build, publish, run, approve and debug the slice from the browser", async ({
  page,
}) => {
  const info = stack();
  const assignee = oidOf(info.token);
  await addCursor(page);
  const failures: string[] = [];
  const watch = (target: Page) =>
    target.on("response", (response) => {
      if (response.url().includes("/api/") && response.status() >= 500)
        failures.push(`${response.status()} ${response.url()}`);
    });
  watch(page);
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const select = (node: string) =>
    click(
      page.getByRole("button", { name: `Select ${node}`, exact: true }).first(),
    );
  const notice = (text: string | RegExp) =>
    expect(
      page.getByRole("status").filter({ hasText: text }).first(),
    ).toBeVisible();

  await page.goto(info.url + "/");
  await click(button("Projects"));
  await page
    .getByLabel("Organization ID", { exact: true })
    .fill(info.organization_id);
  await page
    .getByLabel("Environment ID", { exact: true })
    .fill(info.environment_id);
  await page.getByLabel("Access token", { exact: true }).fill(info.token);
  await click(button("Connect"));

  // 1. Start from the purchase starter; both approvals go to the signed-in demo user.
  await page
    .getByLabel("Starter")
    .selectOption({ label: "Purchase requisition" });
  await page.getByLabel("Project ID").fill(PROJECT);
  await page.getByLabel("Project name").fill("UI slice");
  await page.getByLabel("manager assignee user ID").fill(assignee);
  await page.getByLabel("finance assignee user ID").fill(assignee);
  await click(button("Create draft"));
  await expect(
    page.getByText(/Created Purchase requisition draft/),
  ).toBeVisible();

  // 2. HTTP step pinned to the real hr-api fixture.
  await select("start");
  await click(button("Insert HTTP step"));
  const http = page.getByRole("form", { name: "HTTP step settings" });
  await http.getByLabel("Known connection revisions").selectOption({
    label: await http.getByRole("option", { name: /hr-api/ }).innerText(),
  });
  await http.getByLabel("Fixture digest").fill(info.fixture_digests["hr-api"]);
  await http.getByLabel("Path").fill("/employees/status");
  await click(
    http.getByRole("button", { name: "Apply HTTP settings", exact: true }),
  );
  await expect(page.getByText(/HTTP step updated locally/)).toBeVisible();

  // 3. Decision from the Activity palette: large requests go to the manager, the rest end.
  await click(button("Activities"));
  const catalog = page.getByRole("region", { name: "Activity catalog" });
  await catalog.getByLabel("Search activities").fill("decision");
  await click(
    catalog.getByRole("button", { name: "Add Decision", exact: true }),
  );
  const rules = page.getByRole("region", { name: "Decision rules" });
  await rules.getByLabel("Branch name").first().fill("review");
  await rules.getByLabel("Branch name").first().blur();
  await rules.getByLabel("When").selectOption("input");
  await rules.getByLabel("Input JSON Pointer").fill("/amount");
  await rules.getByLabel("Input JSON Pointer").blur();
  await rules.getByLabel("Operator").selectOption({ label: "at least" });
  await rules.getByLabel("Value").fill("1000");
  await rules.getByLabel("Value").blur();
  await rules
    .getByRole("group", { name: "Rule 1" })
    .getByLabel("Go to")
    .selectOption({ label: "manager (manager)" });
  await rules.getByLabel("Default branch name").fill("auto");
  await rules.getByLabel("Default branch name").blur();
  await rules
    .getByRole("group", { name: /Default branch/ })
    .getByLabel("Go to")
    .selectOption({ label: "end (end)" });

  // 4. One approval is enough: drop the finance step; the manager now feeds the end step.
  await select("finance");
  await click(button("Delete step"));

  // 5. Save, validate against the real API, publish, activate (graph.v1) and start.
  await click(button("Save project"));
  await notice(/Saved project revision 2/);
  await click(button("Validate"));
  await notice(/Validation passed/);
  await click(button("Publish release"));
  await notice("Release published.");
  await click(button("Activate"));
  await notice("Release activated.");

  // 6. Start with a large amount; the canvas overlay follows the real run to the approval.
  await page.getByLabel("Start input JSON").fill(
    JSON.stringify({
      requester: "ada",
      item: "laptop",
      amount: AMOUNT,
      currency: "USD",
    }),
  );
  await click(button("Start execution"));
  await notice("Execution started.");
  const overlay = page.getByRole("status", { name: "Run progress overlay" });
  await expect(overlay).toBeVisible();
  await expect(page.getByText(/Run progress: waiting_approval/)).toBeVisible();
  await expect(
    page.locator("[data-run-state='completed']").first(),
  ).toBeVisible();
  await expect(page.locator("[data-route-taken='true']").first()).toBeVisible();

  // 7. HT-T03a-2/3: deep-link from ReleaseControls into Tasks (same App session), approve the
  // graph.v1 branch task, then confirm Temporal outcome routing via the signed progress API
  // (App swaps to the Tasks view, so the canvas overlay unmounts by design).
  const executionId = (
    await page
      .locator("dt", { hasText: /^Execution$/ })
      .locator("xpath=following-sibling::dd")
      .innerText()
  ).trim();
  expect(executionId).toMatch(/^nf-/);
  await click(button("Open tasks for this run"));
  await expect(
    page.getByRole("heading", { name: "Task portal" }),
  ).toBeVisible();
  await expect(page.getByLabel("Filter by run ID")).toHaveValue(executionId);
  await click(
    page
      .getByRole("listitem")
      .filter({ hasText: executionId })
      .getByRole("button", { name: /^Open task / }),
  );
  const detail = page.getByRole("region", { name: "Task detail" });
  await expect(detail.getByText("Managed form")).toBeVisible();
  await detail.getByLabel(/confirmed/).check();
  await click(detail.getByRole("button", { name: "Submit form", exact: true }));
  await click(detail.getByRole("button", { name: "Approve", exact: true }));
  await expect(
    page
      .getByRole("status")
      .filter({ hasText: /Task approved\. Run nf-/ })
      .first(),
  ).toBeVisible();

  // 8. Real Temporal completion after the deep-linked approval (progress route, not remounted UI).
  type Progress = {
    run_state: string;
    nodes: { node_id: string; state: string }[];
  };
  await expect
    .poll(
      async () => {
        const { status, body } = await api<Progress>(
          info,
          `/projects/${PROJECT}/executions/${executionId}/progress`,
        );
        if (status !== 200) return `http-${status}`;
        const end = body.nodes.find((node) => node.node_id === "end");
        return `${body.run_state}:${end?.state ?? "missing"}`;
      },
      { timeout: 60_000 },
    )
    .toBe("completed:completed");
  const finished = await api<Progress>(
    info,
    `/projects/${PROJECT}/executions/${executionId}/progress`,
  );
  expect(
    finished.body.nodes.filter((node) => node.state === "completed").length,
  ).toBeGreaterThanOrEqual(5);

  // 9. Dev debug session on the same release: a small amount takes the default route to the end.
  const debug = await page.context().newPage();
  await addCursor(debug);
  watch(debug);
  await debug.goto(info.url + "/");
  await click(debug.getByRole("button", { name: "Debugger", exact: true }));
  await debug
    .getByLabel("Organization", { exact: true })
    .fill(info.organization_id);
  await debug
    .getByLabel("Environment", { exact: true })
    .fill(info.environment_id);
  await debug.getByLabel("Access token", { exact: true }).fill(info.token);
  await click(debug.getByRole("button", { name: "Connect", exact: true }));
  await debug.getByLabel("Project", { exact: true }).selectOption(PROJECT);
  await debug.getByLabel("Workflow ID").fill("purchase-requisition");
  await debug.getByLabel("Source revision").fill("2");
  await debug.getByLabel(/Interpreter/).selectOption("graph.v1");
  await debug.getByLabel(/Breakpoints/).fill("http-1");
  await debug.getByLabel("Workflow input JSON").fill(
    JSON.stringify({
      requester: "ada",
      item: "pen",
      amount: 40,
      currency: "USD",
    }),
  );
  await click(
    debug.getByRole("button", { name: "Start debug session", exact: true }),
  );
  const controls = debug.getByRole("region", { name: "Runtime controls" });
  const inspector = debug.getByRole("region", { name: "Variable inspector" });
  const paused = (node: string) =>
    expect(
      controls.getByText(new RegExp(`Runtime paused at ${node} `)),
    ).toBeVisible();
  await paused("http-1");
  await click(controls.getByRole("button", { name: "Step over", exact: true }));
  await paused("decision-1");
  await click(controls.getByRole("button", { name: "Continue", exact: true }));
  await expect(controls.getByText(/#\d+ completed · completed/)).toBeVisible();

  await inspector.getByLabel("Selected node").fill("decision-1");
  await click(
    inspector.getByRole("button", { name: "Decision route", exact: true }),
  );
  const route = debug.getByLabel("Decision route", { exact: true });
  await expect(route).toContainText("Took port");
  await expect(route).toContainText("auto");
  await expect(route).toContainText("default port; no rule matched");

  await click(
    inspector.getByRole("button", { name: "Workflow inputs", exact: true }),
  );
  await expect(inspector).toContainText(
    "Redacted paths: /amount, /currency, /item, /requester",
  );
  await inspector.getByLabel("Selected node").fill("http-1");
  await click(
    inspector.getByRole("button", { name: "Step output", exact: true }),
  );
  await expect(inspector.getByText(/Step output · http-1/)).toBeVisible();
  await expect(inspector).not.toContainText(info.token);

  await click(
    controls.getByRole("button", { name: "Reconnect baseline", exact: true }),
  );
  // DB-A7 subset: reconnect keeps the completed snapshot and redacted inspection order.
  await expect(controls.getByText(/#\d+ completed · completed/)).toBeVisible();
  await expect(inspector).toContainText("Step output · http-1");
  await expect(inspector).toContainText(
    "Redacted paths: /amount, /currency, /item, /requester",
  );

  // 10. Nothing failed server-side and the token never reached browser storage.
  expect(failures).toEqual([]);
  for (const target of [page, debug]) {
    const stored = await target.evaluate(() =>
      JSON.stringify([
        { ...localStorage },
        { ...sessionStorage },
        document.cookie,
      ]),
    );
    expect(stored).not.toContain(info.token);
  }
});
