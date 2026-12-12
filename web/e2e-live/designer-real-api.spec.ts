import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { addCursor, api, click, oidOf, stack } from "./support";

// TVD-47: Designer leftovers against the real local launcher (serve --ui), real SQLite and
// real Temporal. Dev-mode token and mock connector only — not Entra or production providers.
// Covers F03-T004d/e real-validator issues + publish block, F03-T007e browser-vs-real-backend,
// F03-T008e live stale-revision conflict, and NF-T016d-c authoring fork/join from the canvas.
test.use({ video: { mode: "on", size: { width: 1360, height: 900 } } });

const ROOT = resolve(import.meta.dirname, "..", "..");

function fixture(name: string) {
  return JSON.parse(
    readFileSync(
      resolve(
        ROOT,
        "nexusflow/tests/fixtures/mvp_slice/invalid",
        `${name}.json`,
      ),
      "utf-8",
    ),
  ) as { content: Record<string, unknown> };
}

async function connect(page: Page) {
  const info = stack();
  await addCursor(page);
  const failures: string[] = [];
  page.on("response", (response) => {
    if (response.url().includes("/api/") && response.status() >= 500)
      failures.push(`${response.status()} ${response.url()}`);
  });
  await page.goto(info.url + "/");
  await click(page.getByRole("button", { name: "Projects", exact: true }));
  await page
    .getByLabel("Organization ID", { exact: true })
    .fill(info.organization_id);
  await page
    .getByLabel("Environment ID", { exact: true })
    .fill(info.environment_id);
  await page.getByLabel("Access token", { exact: true }).fill(info.token);
  await click(page.getByRole("button", { name: "Connect", exact: true }));
  return { info, failures };
}

function button(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true });
}

async function selectNode(page: Page, node: string) {
  // Prefer the outline: canvas nodes often overlap after fork/join insert.
  const outline = page.getByRole("navigation", { name: "Workflow outline" });
  const inspect = outline.getByRole("button", {
    name: `Inspect ${node}`,
    exact: true,
  });
  if ((await inspect.count()) > 0) {
    await click(inspect);
    return;
  }
  await click(
    page.getByRole("button", { name: `Select ${node}`, exact: true }).first(),
  );
}

async function notice(page: Page, text: string | RegExp) {
  await expect(
    page.getByRole("status").filter({ hasText: text }).first(),
  ).toBeVisible();
}

test("F03-T004d: unconfigured HTTP surfaces real located issues and blocks publish", async ({
  page,
}) => {
  const { info, failures } = await connect(page);
  const projectId = `http-val-${Date.now().toString(36)}`;
  const assignee = oidOf(info.token);

  await page
    .getByLabel("Starter")
    .selectOption({ label: "Purchase requisition" });
  await page.getByLabel("Project ID").fill(projectId);
  await page.getByLabel("Project name").fill("HTTP validation");
  await page.getByLabel("manager assignee user ID").fill(assignee);
  await page.getByLabel("finance assignee user ID").fill(assignee);
  await click(button(page, "Create draft"));
  await expect(
    page.getByText(/Created Purchase requisition draft/),
  ).toBeVisible();

  await selectNode(page, "start");
  await click(button(page, "Insert HTTP step"));
  await expect(
    page.getByRole("form", { name: "HTTP step settings" }),
  ).toBeVisible();
  // A Decision forces graph.v1 so the F03-T002c validator owns the HTTP check.
  await selectNode(page, "HTTP request");
  await click(button(page, "Insert Decision"));
  await expect(
    page.getByRole("region", { name: "Decision rules" }),
  ).toBeVisible();
  await click(button(page, "Save project"));
  await notice(page, /Saved project revision 2/);

  await click(button(page, "Validate"));
  await notice(page, /Validation found \d+ issue/);
  const issues = page.getByRole("status", { name: "Validation issues" });
  await expect(issues).toBeVisible();
  await expect(
    issues.getByText(/invalid_http_input|missing_resource/),
  ).toBeVisible();
  await expect(page.locator("[data-publish-blocked='true']")).toBeVisible();
  await expect(
    page.getByText("Publish is blocked until Designer validation passes"),
  ).toBeVisible();
  await click(issues.getByRole("button", { name: /^Show / }).first());
  await expect(
    page.getByRole("form", { name: "HTTP step settings" }),
  ).toBeVisible();
  expect(failures).toEqual([]);
});

test("F03-T004e: missing default and unpaired join from the real validator", async ({
  page,
}) => {
  const { info, failures } = await connect(page);
  const assignee = oidOf(info.token);

  for (const [name, code] of [
    ["missing-default-branch", "missing_default_branch"],
    ["unpaired-join", "unmatched_join"],
  ] as const) {
    const projectId = `${name}-${Date.now().toString(36)}`.slice(0, 64);
    await page
      .getByLabel("Starter")
      .selectOption({ label: "Purchase requisition" });
    await page.getByLabel("Project ID").fill(projectId);
    await page.getByLabel("Project name").fill(name);
    await page.getByLabel("manager assignee user ID").fill(assignee);
    await page.getByLabel("finance assignee user ID").fill(assignee);
    await click(button(page, "Create draft"));
    await expect(
      page.getByText(/Created Purchase requisition draft/),
    ).toBeVisible();

    const body = fixture(name);
    const content = structuredClone(body.content) as {
      workflows: Array<{
        nodes: Array<{
          node_id?: string;
          input_mapping?: Record<string, unknown>;
        }>;
      }>;
    };
    for (const workflow of content.workflows ?? []) {
      for (const node of workflow.nodes ?? []) {
        const mapping = node.input_mapping;
        if (!mapping || typeof mapping.connection_id !== "string") continue;
        const digest = info.fixture_digests[mapping.connection_id];
        if (digest) mapping.fixture_digest = digest;
        if (node.node_id === "approve" && mapping.human_task) {
          (mapping.human_task as { user_ids: string[] }).user_ids = [assignee];
        }
      }
    }
    const saved = await api(info, `/projects/${projectId}`, {
      method: "PUT",
      body: JSON.stringify({
        expected_revision: 1,
        summary: `Seed ${name}`,
        content,
      }),
    });
    expect(saved.status).toBe(200);

    // Re-open without retaining the old purchase-requisition workflow id.
    await click(
      page.getByRole("button", { name: `Open ${projectId}`, exact: true }),
    );
    await expect(page.getByText(/Loaded project revision 2/)).toBeVisible();
    await click(button(page, "Validate"));
    await notice(page, /Validation found \d+ issue/);
    const issues = page.getByRole("status", { name: "Validation issues" });
    await expect(issues.getByText(new RegExp(code))).toBeVisible();
    await expect(page.locator("[data-publish-blocked='true']")).toBeVisible();
    await expect(
      page.getByText("Publish is blocked until Designer validation passes"),
    ).toBeVisible();
  }
  expect(failures).toEqual([]);
});

test("F03-T008e: live stale-revision conflict blocks publish", async ({
  page,
}) => {
  const { info, failures } = await connect(page);
  const projectId = `stale-${Date.now().toString(36)}`;
  const assignee = oidOf(info.token);

  await page
    .getByLabel("Starter")
    .selectOption({ label: "Purchase requisition" });
  await page.getByLabel("Project ID").fill(projectId);
  await page.getByLabel("Project name").fill("Stale revision");
  await page.getByLabel("manager assignee user ID").fill(assignee);
  await page.getByLabel("finance assignee user ID").fill(assignee);
  await click(button(page, "Create draft"));
  await expect(
    page.getByText(/Created Purchase requisition draft/),
  ).toBeVisible();

  await selectNode(page, "manager");
  await page.getByLabel("Step name", { exact: true }).fill("Manager review");
  await click(page.getByRole("button", { name: "Apply changes", exact: true }));
  await click(button(page, "Save project"));
  await notice(page, /Saved project revision 2/);
  await click(button(page, "Validate"));
  await notice(page, /Validation passed/);

  const head = await api<{ revision: number; content: unknown }>(
    info,
    `/projects/${projectId}`,
  );
  expect(head.status).toBe(200);
  const bumped = await api(info, `/projects/${projectId}`, {
    method: "PUT",
    body: JSON.stringify({
      expected_revision: head.body.revision,
      summary: "Concurrent edit from API",
      content: head.body.content,
    }),
  });
  expect(bumped.status).toBe(200);

  // Designer still holds revision 2; publish resolves runtime against the live head.
  await click(button(page, "Publish release"));
  await expect(
    page.getByText(
      /conflicting release or activation|Reload activation state|conflict/i,
    ),
  ).toBeVisible();
  expect(failures).toEqual([]);
});

test("NF-T016d-c: author fork/join from the canvas against the real API", async ({
  page,
}) => {
  const { info, failures } = await connect(page);
  const projectId = `fork-join-${Date.now().toString(36)}`;
  const assignee = oidOf(info.token);

  await page
    .getByLabel("Starter")
    .selectOption({ label: "Purchase requisition" });
  await page.getByLabel("Project ID").fill(projectId);
  await page.getByLabel("Project name").fill("Fork join canvas");
  await page.getByLabel("manager assignee user ID").fill(assignee);
  await page.getByLabel("finance assignee user ID").fill(assignee);
  await click(button(page, "Create draft"));
  await expect(
    page.getByText(/Created Purchase requisition draft/),
  ).toBeVisible();

  // Insert parallel while existing approvals still provide a human_task template,
  // then replace the branch assignee explicitly (closes the pending-assignment gap).
  await selectNode(page, "start");
  await click(button(page, "Insert parallel block"));
  await expect(
    page.getByRole("region", { name: "Parallel branches" }),
  ).toBeVisible();

  await selectNode(page, "Branch approval");
  const assignees = page.getByRole("form", { name: "Approval assignees" });
  await assignees.getByLabel("Assignee user IDs").fill(assignee);
  await click(assignees.getByRole("button", { name: "Apply assignees" }));
  await expect(
    page.getByText(/Approval assignees updated locally/),
  ).toBeVisible();

  await selectNode(page, "Branch HTTP request");
  const http = page.getByRole("form", { name: "HTTP step settings" });
  await http.getByLabel("Known connection revisions").selectOption({
    label: await http.getByRole("option", { name: /audit-api/ }).innerText(),
  });
  await http
    .getByLabel("Fixture digest")
    .fill(info.fixture_digests["audit-api"]);
  await http.getByLabel("Method").selectOption("POST");
  await http.getByLabel("Path").fill("/audits");
  await http
    .getByLabel("JSON body (object)")
    .fill(JSON.stringify({ event: "slice-review" }));
  await click(
    http.getByRole("button", { name: "Apply HTTP settings", exact: true }),
  );
  await expect(page.getByText(/HTTP step updated locally/)).toBeVisible();

  await selectNode(page, "manager");
  await click(button(page, "Delete step"));
  await expect(page.getByText(/Step removed locally/)).toBeVisible();
  await selectNode(page, "finance");
  await click(button(page, "Delete step"));
  await expect(page.getByText(/Step removed locally/)).toBeVisible();

  await click(button(page, "Save project"));
  await notice(page, /Saved project revision 2/);
  await click(button(page, "Validate"));
  await notice(page, /Validation passed/);
  await click(button(page, "Publish release"));
  await notice(page, "Release published.");
  await click(button(page, "Activate"));
  await notice(page, "Release activated.");

  await page.getByLabel("Start input JSON").fill(
    JSON.stringify({
      requester: "ada",
      item: "laptop",
      amount: 2500,
      currency: "USD",
    }),
  );
  await click(button(page, "Start execution"));
  await notice(page, "Execution started.");
  await expect(page.getByText(/Run progress: waiting_approval/)).toBeVisible();

  const executionId = (
    await page
      .locator("dt", { hasText: /^Execution$/ })
      .locator("xpath=following-sibling::dd")
      .innerText()
  ).trim();
  expect(executionId).toMatch(/^nf-/);

  const tasksPage = await page.context().newPage();
  await addCursor(tasksPage);
  await tasksPage.goto(info.url + "/");
  await click(tasksPage.getByRole("button", { name: "Tasks", exact: true }));
  await tasksPage
    .getByLabel("Organization ID", { exact: true })
    .fill(info.organization_id);
  await tasksPage
    .getByLabel("Environment ID", { exact: true })
    .fill(info.environment_id);
  await tasksPage.getByLabel("Access token", { exact: true }).fill(info.token);
  await click(tasksPage.getByRole("button", { name: "Connect", exact: true }));
  await tasksPage.getByLabel("Filter by run ID").fill(executionId);
  await click(
    tasksPage.getByRole("button", { name: "Refresh inbox", exact: true }),
  );
  await click(
    tasksPage
      .getByRole("listitem")
      .filter({ hasText: executionId })
      .getByRole("button", { name: /^Open task / }),
  );
  const detail = tasksPage.getByRole("region", { name: "Task detail" });
  // Parallel branch approval copies the purchase managed form; submit then approve.
  if (
    await detail
      .getByText("Managed form")
      .isVisible()
      .catch(() => false)
  ) {
    await detail.getByLabel(/confirmed/).check();
    await click(
      detail.getByRole("button", { name: "Submit form", exact: true }),
    );
  }
  await click(detail.getByRole("button", { name: "Approve", exact: true }));
  await expect(
    tasksPage
      .getByRole("status")
      .filter({ hasText: /Task approved\. Run nf-/ })
      .first(),
  ).toBeVisible();

  await page.bringToFront();
  await expect(page.getByText(/Run progress: completed/)).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Select end", exact: true }).first(),
  ).toHaveAttribute("data-run-state", "completed");
  expect(failures).toEqual([]);
});
