import { expect, test, type Page } from "@playwright/test";
import { templateList } from "../tests/project-fixtures";

/**
 * TVD-36: honest Chromium acceptance for canvas interactions that landed under
 * TVD-27 siblings. Fake-HTTP Projects routes are not production providers.
 * Local sample cases do not claim WCAG/AT certification.
 */
const TOKEN = "browser-only-canvas-token";
const API = "**/api/v1/organizations/acme/environments/dev/**";

test.use({
  viewport: { width: 1360, height: 900 },
  video: { mode: "on", size: { width: 1360, height: 900 } },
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

function linearStartEnd() {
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
    layout: {
      nexus_flow_designer: {
        schema_version: "0.1",
        workflows: {
          flow: {
            nodes: {
              start: { label: "start", description: "", x: 400, y: 120 },
              end: { label: "end", description: "", x: 400, y: 420 },
            },
          },
        },
      },
    },
  };
}

/** proof.v1 wait graph matching the CanvasConnectors rewire fixture shape. */
function connectorRewireContent() {
  return {
    schema_version: "0.1",
    forms: [],
    activity_refs: [],
    connections: [],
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
            node_id: "a",
            kind: "wait",
            named_ports: { inputs: ["in"], outputs: ["out"] },
            input_mapping: { seconds: 30 },
          },
          {
            node_id: "b",
            kind: "wait",
            named_ports: { inputs: ["in"], outputs: ["out"] },
            input_mapping: { seconds: 45 },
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
            target_node_id: "a",
            target_port: "in",
          },
          {
            source_node_id: "a",
            source_port: "out",
            target_node_id: "end",
            target_port: "in",
          },
          {
            source_node_id: "b",
            source_port: "out",
            target_node_id: "end",
            target_port: "in",
          },
        ],
        error_routes: [],
      },
    ],
    layout: {
      nexus_flow_designer: {
        schema_version: "0.1",
        workflows: {
          flow: {
            nodes: {
              start: { label: "Start", description: "", x: 200, y: 80 },
              a: { label: "Wait A", description: "", x: 200, y: 220 },
              b: { label: "Wait B", description: "", x: 420, y: 220 },
              end: { label: "End", description: "", x: 200, y: 400 },
            },
          },
        },
      },
    },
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

async function connectProjects(page: Page) {
  await page.getByRole("button", { name: "Projects", exact: true }).click();
  await page.getByLabel("Organization ID", { exact: true }).fill("acme");
  await page.getByLabel("Environment ID", { exact: true }).fill("dev");
  await page.getByLabel("Access token", { exact: true }).fill(TOKEN);
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await page.getByRole("button", { name: "Open flow", exact: true }).click();
}

/** Dispatch a real PointerEvent (Playwright mouse can miss React pointerId filters). */
async function pointerOn(
  page: Page,
  selector: string,
  type: "pointerdown" | "pointermove" | "pointerup",
  clientX: number,
  clientY: number,
  pointerId = 1,
) {
  await page.evaluate(
    ({ selector, type, clientX, clientY, pointerId }) => {
      const target =
        selector === "window" ? window : document.querySelector(selector);
      if (!target) throw new Error(`missing ${selector}`);
      target.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          cancelable: true,
          clientX,
          clientY,
          pointerId,
          pointerType: "mouse",
          isPrimary: true,
          button: type === "pointermove" ? -1 : 0,
          buttons: type === "pointerup" ? 0 : 1,
        }),
      );
    },
    { selector, type, clientX, clientY, pointerId },
  );
}

async function stubProjectApi(
  page: Page,
  store: { revision: number; content: unknown },
) {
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
    if (url.includes("/validation")) return route.fulfill({ json: [] });
    if (url.includes("/projects?"))
      return route.fulfill({
        json: [
          {
            scope: { organization_id: "acme", environment_id: "dev" },
            project_id: "flow",
            name: "Canvas interaction flow",
            head_revision: store.revision,
          },
        ],
      });
    if (method === "PUT" && url.endsWith("/projects/flow")) {
      const body = request.postDataJSON();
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
}

test.beforeEach(async ({ page }) => {
  await addCursor(page);
});

test("space-pan, wheel zoom, and minimap update the sample viewport", async ({
  page,
}) => {
  await page.goto("/");
  const viewport = page.getByTestId("canvas-viewport");
  await expect(viewport).toBeVisible();
  await expect(page.getByTestId("canvas-minimap")).toBeVisible();

  const beforeZoom = Number(await viewport.getAttribute("data-canvas-zoom"));
  await page.getByRole("button", { name: "Zoom in", exact: true }).click();
  await expect
    .poll(async () => Number(await viewport.getAttribute("data-canvas-zoom")))
    .toBeGreaterThan(beforeZoom);

  const midZoom = Number(await viewport.getAttribute("data-canvas-zoom"));
  const box = await viewport.boundingBox();
  expect(box).not.toBeNull();
  await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
  await page.mouse.wheel(0, 400);
  await expect
    .poll(async () => Number(await viewport.getAttribute("data-canvas-zoom")))
    .toBeLessThan(midZoom);

  const scrollBefore = await viewport.evaluate((el) => ({
    left: el.scrollLeft,
    top: el.scrollTop,
  }));
  await page.keyboard.down(" ");
  await expect(viewport).toHaveAttribute("data-space-pan", "true");
  const world = page.locator(".canvas-world");
  const worldBox = await world.boundingBox();
  expect(worldBox).not.toBeNull();
  await page.mouse.move(worldBox!.x + 200, worldBox!.y + 160);
  await page.mouse.down();
  await page.mouse.move(worldBox!.x + 120, worldBox!.y + 90, { steps: 8 });
  await page.mouse.up();
  await page.keyboard.up(" ");
  await expect(viewport).not.toHaveAttribute("data-space-pan");
  const scrollAfter = await viewport.evaluate((el) => ({
    left: el.scrollLeft,
    top: el.scrollTop,
  }));
  expect(
    Math.abs(scrollAfter.left - scrollBefore.left) +
      Math.abs(scrollAfter.top - scrollBefore.top),
  ).toBeGreaterThan(0);

  await page.getByRole("button", { name: "Fit workflow", exact: true }).click();
  await page
    .getByRole("button", { name: "Pan canvas using minimap", exact: true })
    .click({ position: { x: 20, y: 20 } });
  await expect(
    page.getByRole("button", { name: "Select Start", exact: true }),
  ).toBeVisible();
});

test("sample connector draft cancels, redundant delete undoes, align undoes", async ({
  page,
}) => {
  await page.goto("/");
  await expect(
    page.getByRole("button", { name: "Output port out on Start", exact: true }),
  ).toBeVisible();

  const statusOut = page.getByRole("button", {
    name: "Output port out on Set request status",
    exact: true,
  });
  const box = await statusOut.boundingBox();
  expect(box).not.toBeNull();
  const sx = box!.x + box!.width / 2;
  const sy = box!.y + box!.height / 2;
  await pointerOn(
    page,
    '[aria-label="Output port out on Set request status"]',
    "pointerdown",
    sx,
    sy,
  );
  await pointerOn(page, "window", "pointermove", sx + 40, sy - 60);
  await expect(page.locator(".canvas-connect-draft")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(page.locator(".canvas-connect-draft")).toHaveCount(0);

  const statusEdge = page.locator(
    'path.canvas-edge-hit[data-edge-id="status-end"]',
  );
  await statusEdge.click({ force: true });
  await page.keyboard.press("Delete");
  await expect(statusEdge).toHaveCount(0);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(statusEdge).toHaveCount(1);

  const approval = page.getByRole("button", {
    name: "Select Manager approval",
    exact: true,
  });
  const decision = page.getByRole("button", {
    name: "Select Approval outcome",
    exact: true,
  });
  const reference = page.getByRole("button", {
    name: "Select Create reference",
    exact: true,
  });
  const approvalBox = await approval.boundingBox();
  const decisionBox = await decision.boundingBox();
  const referenceBox = await reference.boundingBox();
  expect(approvalBox).not.toBeNull();
  expect(decisionBox).not.toBeNull();
  expect(referenceBox).not.toBeNull();
  const left = Math.min(approvalBox!.x, decisionBox!.x, referenceBox!.x) - 20;
  const top = Math.min(approvalBox!.y, decisionBox!.y, referenceBox!.y) - 20;
  const right =
    Math.max(
      approvalBox!.x + approvalBox!.width,
      decisionBox!.x + decisionBox!.width,
      referenceBox!.x + referenceBox!.width,
    ) + 20;
  const bottom =
    Math.max(
      approvalBox!.y + approvalBox!.height,
      decisionBox!.y + decisionBox!.height,
      referenceBox!.y + referenceBox!.height,
    ) + 20;
  await page.mouse.move(left, top);
  await page.mouse.down();
  await page.mouse.move(right, bottom, { steps: 10 });
  await page.mouse.up();
  await expect(approval).toHaveAttribute("aria-pressed", "true");
  await expect(decision).toHaveAttribute("aria-pressed", "true");
  await expect(reference).toHaveAttribute("aria-pressed", "true");

  // Align left is edge-aware (radii differ by kind); assert screen box left edges.
  const decisionBoxBefore = await decision.boundingBox();
  expect(decisionBoxBefore).not.toBeNull();
  await page.getByRole("button", { name: "Align left", exact: true }).click();
  await expect
    .poll(async () => {
      const alignedApproval = await approval.boundingBox();
      const alignedDecision = await decision.boundingBox();
      return Math.abs(alignedApproval!.x - alignedDecision!.x);
    })
    .toBeLessThan(2);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect
    .poll(async () => {
      const restored = await decision.boundingBox();
      return Math.abs(restored!.x - decisionBoxBefore!.x);
    })
    .toBeLessThan(2);
});

test("fake-HTTP Projects: palette drag Decision inserts at drop point", async ({
  page,
}) => {
  const store = { revision: 1, content: linearStartEnd() as any };
  await stubProjectApi(page, store);
  await page.goto("/");
  await connectProjects(page);

  await page.getByRole("button", { name: "Activities", exact: true }).click();
  const catalog = page.getByRole("region", { name: "Activity catalog" });
  await expect(catalog).toBeVisible();
  await catalog.getByLabel("Search activities").fill("decision");
  const card = catalog.getByRole("button", {
    name: "Add Decision",
    exact: true,
  });
  await expect(card).toHaveAttribute("data-palette-draggable", "true");

  const start = page.getByRole("button", {
    name: "Select start",
    exact: true,
  });
  const startBox = await start.boundingBox();
  const cardBox = await card.boundingBox();
  expect(startBox).not.toBeNull();
  expect(cardBox).not.toBeNull();

  const cardSelector = '[aria-label="Add Decision"]';
  async function dragPaletteCardToward(targetX: number, targetY: number) {
    const fresh = await card.boundingBox();
    expect(fresh).not.toBeNull();
    const ox = fresh!.x + fresh!.width / 2;
    const oy = fresh!.y + fresh!.height / 2;
    await pointerOn(page, cardSelector, "pointerdown", ox, oy);
    // Allow PaletteDragLayer effect to subscribe before the threshold move.
    await page.waitForTimeout(30);
    await pointerOn(page, "window", "pointermove", targetX, targetY);
  }

  await dragPaletteCardToward(
    cardBox!.x + cardBox!.width / 2,
    cardBox!.y + cardBox!.height / 2 + 80,
  );
  await expect(page.locator('[data-palette-drag-kind="decision"]')).toHaveCount(
    1,
  );
  await page.keyboard.press("Escape");
  await expect(page.locator('[data-palette-drag-kind="decision"]')).toHaveCount(
    0,
  );

  await dragPaletteCardToward(
    startBox!.x + startBox!.width / 2,
    startBox!.y + startBox!.height / 2,
  );
  await expect(
    page.locator('[data-palette-drag-kind="decision"]'),
  ).toHaveAttribute("data-palette-drag-valid", "true");
  await pointerOn(
    page,
    "window",
    "pointerup",
    startBox!.x + startBox!.width / 2,
    startBox!.y + startBox!.height / 2,
  );
  await expect(
    page.getByRole("region", { name: "Decision rules" }),
  ).toBeVisible();
  await expect(
    page.getByText(
      /Decision inserted from the Activity palette at the drop point/i,
    ),
  ).toBeVisible();
});

test("fake-HTTP Projects: rewire Wait A onto Wait B and delete redundant edge", async ({
  page,
}) => {
  const store = { revision: 1, content: connectorRewireContent() as any };
  await stubProjectApi(page, store);
  await page.goto("/");
  await connectProjects(page);

  await expect(
    page.getByRole("button", {
      name: "Output port out on Wait A",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", {
      name: "Input port in on Wait B",
      exact: true,
    }),
  ).toBeVisible();
  // Projection assigns edge-0 start→a, edge-1 a→end, edge-2 b→end.
  // Visible stroke <g> and hit <path> both carry data-edge-id; assert hits only.
  const edge1 = page.locator('path.canvas-edge-hit[data-edge-id="edge-1"]');
  const edge2 = page.locator('path.canvas-edge-hit[data-edge-id="edge-2"]');
  await expect(edge1).toHaveCount(1);
  await expect(edge2).toHaveCount(1);

  // Redundant b→end can be deleted while a→end still reaches End.
  await edge2.click({ force: true });
  await page.keyboard.press("Delete");
  await expect(edge2).toHaveCount(0);
  await expect(page.getByText(/Connector deleted/i)).toBeVisible();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(edge2).toHaveCount(1);

  const outA = page.getByRole("button", {
    name: "Output port out on Wait A",
    exact: true,
  });
  const inB = page.getByRole("button", {
    name: "Input port in on Wait B",
    exact: true,
  });
  const outBox = await outA.boundingBox();
  const inBox = await inB.boundingBox();
  expect(outBox).not.toBeNull();
  expect(inBox).not.toBeNull();
  const ox = outBox!.x + outBox!.width / 2;
  const oy = outBox!.y + outBox!.height / 2;
  const ix = inBox!.x + inBox!.width / 2;
  const iy = inBox!.y + inBox!.height / 2;

  await pointerOn(
    page,
    '[aria-label="Output port out on Wait A"]',
    "pointerdown",
    ox,
    oy,
  );
  await pointerOn(page, "window", "pointermove", ix, iy);
  await expect(page.locator(".canvas-connect-draft")).toHaveCount(1);
  await pointerOn(page, "window", "pointerup", ix, iy);
  // Rewire keeps projected edge id; target becomes Wait B.
  await expect(page.getByText(/Connector rewired/i)).toBeVisible();
  await expect(edge1).toHaveCount(1);
  await expect(edge2).toHaveCount(1);

  await page.getByRole("button", { name: "Undo", exact: true }).click();
  // Notice text may linger; document undo restores a→end so b→end is redundant again.
  await edge2.click({ force: true });
  await page.keyboard.press("Delete");
  await expect(edge2).toHaveCount(0);
  await expect(page.getByText(/Connector deleted/i)).toBeVisible();
});
