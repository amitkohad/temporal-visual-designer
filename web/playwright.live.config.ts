import { defineConfig, devices } from "@playwright/test";

// NF-T016d: browser acceptance against the real `nexusflow-local serve --ui` launcher on a real
// local Temporal dev server. Global setup builds a fresh local-demo state directory, starts the
// launcher through nexusflow/tests/system/live_stack.py and tears it down afterwards. Nothing here
// uses page.route: every request reaches the real API. Run `npm run build` first.
export default defineConfig({
  testDir: "./e2e-live",
  globalSetup: "./e2e-live/stack.ts",
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: 0,
  timeout: 300_000,
  expect: { timeout: 20_000 },
  reporter: "list",
  outputDir: "./test-results-live",
  use: { trace: "on", viewport: { width: 1360, height: 900 } },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
