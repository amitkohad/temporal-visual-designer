import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { axe } from "vitest-axe";
import App from "../src/App";
import DebuggerPanel from "../src/DebuggerPanel";
import FormBuilder from "../src/FormBuilder";
import Tasks from "../src/Tasks";

/**
 * NF-T017b accessibility smoke only.
 * jsdom cannot certify WCAG contrast or assistive-technology behavior; color-contrast
 * is covered by token-contrast.test.ts. This suite catches unlabeled controls,
 * missing names, and landmark regressions on mounted shells.
 */
const jsdomRules = {
  rules: {
    "color-contrast": { enabled: false },
    "link-in-text-block": { enabled: false },
  },
};

async function expectNoAxeViolations(container: HTMLElement) {
  const results = await axe(container, jsdomRules);
  expect(results.violations).toEqual([]);
}

describe("accessibility readiness smoke (NF-T017b)", () => {
  it("sample workspace shell has no serious axe violations under jsdom rules", async () => {
    const { container } = render(<App />);
    await expectNoAxeViolations(container);
  });

  it("tasks connect shell has no serious axe violations under jsdom rules", async () => {
    const { container } = render(<Tasks />);
    await expectNoAxeViolations(container);
  });

  it("forms connect shell has no serious axe violations under jsdom rules", async () => {
    const { container } = render(<FormBuilder onClose={() => undefined} />);
    await expectNoAxeViolations(container);
  });

  it("debugger connect shell has no serious axe violations under jsdom rules", async () => {
    const { container } = render(<DebuggerPanel onClose={() => undefined} />);
    await expectNoAxeViolations(container);
  });
});
