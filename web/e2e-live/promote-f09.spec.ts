import { expect, test, type Page } from "@playwright/test";
import { addCursor, api, click, stack } from "./support";

// F09 live browser (partial — Dev/UAT local-demo, mock connector only):
// F09-A01: secure-transfer into UAT; assert target activation unchanged until explicit activate.
// F09-A02: not exercised here (tamper/Prod denial — keep in API/fake-port suites).
// F09-A03: not exercised here (rollback with in-flight runs — API/T04b-activation-binding-pin).
// F09-A04: not exercised here (Prod evidence — ProdSupport UI / T04c–d).
// F09-A05: optional exact retry not required for this slice; transfer/activate use fresh op IDs.
// F09-A06: not exercised here (incompatible rollback — API).
// Covers: secure transfer → staged not activated; BindingRevision list/put + pin activate;
//         destination config put (optional) then materialize with local-v1 / put revision.
// Backend evidence: implementation-secure-package-transfer.md,
//   implementation-activation-binding-pin.md, implementation-react-package-promote.md,
//   implementation-react-secure-transfer.md, implementation-react-binding-revisions.md,
//   implementation-react-destination-configurations.md.
// Task: F09-T04b / F09-T03 / F09-T05b / NF-T013b browser subset; parents stay open for A01–A06 + prod.

test.use({ video: { mode: "on", size: { width: 1360, height: 900 } } });

const BINDING_ID = `uat-bind-f09-${Date.now().toString(36)}`;
const CONFIG_ID = `uat-config-f09-${Date.now().toString(36)}`;

test("promote welcome via secure transfer, bindings, and activate in UAT", async ({
  page,
}) => {
  const info = stack();
  expect(info.uat_grants).toEqual(
    expect.arrayContaining(["business_author", "organization_administrator"]),
  );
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
  const notice = (text: string | RegExp) =>
    expect(
      page.getByRole("status").filter({ hasText: text }).first(),
    ).toBeVisible();

  const baseline = await api<{ release_id: string | null }>(
    info,
    "/projects/welcome/activation",
    {},
    "uat",
  );
  expect(baseline.status).toBe(200);
  const baselineRelease = baseline.body?.release_id ?? null;

  await page.goto(info.url + "/");
  await click(button("Promote"));

  const promote = page.getByLabel("Package promote");
  await promote
    .getByLabel("Organization ID", { exact: true })
    .fill(info.organization_id);
  await promote.getByLabel("Source environment", { exact: true }).fill("dev");
  await promote.getByLabel("Target environment", { exact: true }).fill("uat");
  await promote.getByLabel("Access token", { exact: true }).fill(info.token);
  await click(promote.getByRole("button", { name: "Connect", exact: true }));

  const exportPanel = promote.getByLabel("Export from source");
  await expect(exportPanel).toBeVisible();
  await exportPanel.getByLabel("Project ID", { exact: true }).fill("welcome");
  await click(exportPanel.getByRole("button", { name: "Use active release" }));
  const releaseField = exportPanel.getByLabel("Release ID", { exact: true });
  await expect(releaseField).not.toHaveValue("");
  const activeRelease = await releaseField.inputValue();
  expect(activeRelease.length).toBeGreaterThan(0);
  await click(exportPanel.getByRole("button", { name: "Export package" }));
  await notice(/Exported /);

  const transferPanel = promote.getByLabel("Secure transfer to target");
  await click(
    transferPanel.getByRole("button", {
      name: "Transfer package",
      exact: true,
    }),
  );
  await notice(/Transfer does not activate/);
  await expect(
    transferPanel.getByRole("heading", { name: "Transfer receipt" }),
  ).toBeVisible();
  await expect(transferPanel.getByText(/→\s*uat/)).toBeVisible();

  const afterTransfer = await api<{ release_id: string | null }>(
    info,
    "/projects/welcome/activation",
    {},
    "uat",
  );
  expect(afterTransfer.status).toBe(200);
  expect(afterTransfer.body?.release_id ?? null).toBe(baselineRelease);

  const configPanel = promote.getByLabel("Materialize destination release");
  await configPanel
    .getByLabel("New configuration revision (optional put)", { exact: true })
    .fill(CONFIG_ID);
  await configPanel
    .getByLabel("Non-secret values JSON", { exact: true })
    .fill(JSON.stringify({ approval_region: "west" }));
  await click(
    configPanel.getByRole("button", { name: "Put configuration", exact: true }),
  );
  await notice(/Stored configuration/);
  await click(
    configPanel.getByRole("button", {
      name: "Refresh configurations",
      exact: true,
    }),
  );
  await expect(
    configPanel.getByRole("button", { name: new RegExp(CONFIG_ID) }),
  ).toBeVisible();
  await click(configPanel.getByRole("button", { name: new RegExp(CONFIG_ID) }));
  await expect(
    configPanel.getByLabel("Configuration revision", { exact: true }),
  ).toHaveValue(CONFIG_ID);

  // Materialize still works with local-v1 readiness; prefer the put revision when selected.
  await click(
    configPanel.getByRole("button", {
      name: "Materialize release",
      exact: true,
    }),
  );
  await notice(/Materialized destination release/);

  const activatePanel = promote.getByLabel("Activate in target");
  await activatePanel
    .getByLabel("New BindingRevision (optional put)", { exact: true })
    .fill(BINDING_ID);
  await activatePanel
    .getByLabel("Connections JSON (secret references only)", { exact: true })
    .fill("[]");
  await click(
    activatePanel.getByRole("button", {
      name: "Put BindingRevision",
      exact: true,
    }),
  );
  await notice(/Stored BindingRevision/);
  await click(
    activatePanel.getByRole("button", {
      name: "Refresh bindings",
      exact: true,
    }),
  );
  await expect(
    activatePanel.getByRole("button", { name: new RegExp(BINDING_ID) }),
  ).toBeVisible();
  await click(
    activatePanel.getByRole("button", { name: new RegExp(BINDING_ID) }),
  );
  await expect(
    activatePanel.getByLabel("BindingRevision pin (optional)", {
      exact: true,
    }),
  ).toHaveValue(BINDING_ID);

  await click(
    activatePanel.getByRole("button", {
      name: "Activate release",
      exact: true,
    }),
  );
  await notice(/pinned to BindingRevision/);
  await expect(
    activatePanel.getByRole("heading", { name: "Target activation" }),
  ).toBeVisible();
  await expect(
    activatePanel.locator("code").filter({ hasText: BINDING_ID }),
  ).toBeVisible();

  const activated = await api<{
    release_id: string | null;
    binding_revision_id?: string | null;
  }>(info, "/projects/welcome/activation", {}, "uat");
  expect(activated.status).toBe(200);
  expect(activated.body.release_id).toBeTruthy();
  expect(activated.body.release_id).not.toBe(baselineRelease);
  expect(activated.body.binding_revision_id).toBe(BINDING_ID);

  expect(failures).toEqual([]);
  const stored = await page.evaluate(() =>
    JSON.stringify([
      { ...localStorage },
      { ...sessionStorage },
      document.cookie,
    ]),
  );
  expect(stored).not.toContain(info.token);
});
