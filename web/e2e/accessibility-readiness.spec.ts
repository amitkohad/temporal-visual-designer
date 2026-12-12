import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

/**
 * NF-T017c Chromium accessibility smoke (not WCAG certification).
 * Color-contrast and other WCAG A/AA tags run under real Chromium layout.
 * `target-size` remains open for dense canvas ports that must sit on node edges
 * (hit areas expanded to 24×24 in canvas.css; residual neighbor overlap is recorded
 * in measured-results / design-handoff, not certified here).
 */
test("sample workspace has no serious Chromium axe violations including contrast", async ({
  page,
}) => {
  await page.goto("/");
  await expect(
    page.getByText("Sample project · changes stay in this tab"),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Skip to workflow", exact: true }),
  ).toBeAttached();

  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .disableRules(["target-size"])
    .analyze();

  const serious = results.violations.filter(
    (violation) =>
      violation.impact === "critical" || violation.impact === "serious",
  );
  expect(
    serious,
    serious
      .map(
        (violation) =>
          `${violation.id} (${violation.impact}): ${violation.help}`,
      )
      .join("\n"),
  ).toEqual([]);
});
