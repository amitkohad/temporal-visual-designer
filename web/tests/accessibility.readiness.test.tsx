import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { axe } from "vitest-axe";
import AdminCatalog from "../src/AdminCatalog";
import App from "../src/App";
import Connections from "../src/Connections";
import DebuggerPanel from "../src/DebuggerPanel";
import FormBuilder from "../src/FormBuilder";
import ProdSupport from "../src/ProdSupport";
import Promote from "../src/Promote";
import Tasks from "../src/Tasks";

/**
 * NF-T017b/c accessibility smoke only.
 * jsdom cannot certify WCAG contrast or assistive-technology behavior; Chromium
 * color-contrast is covered by e2e/accessibility-readiness.spec.ts. This suite
 * catches unlabeled controls, missing names, and landmark regressions on mounted shells.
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

const close = () => undefined;

describe("accessibility readiness smoke (NF-T017b/c)", () => {
  it("sample workspace shell has no serious axe violations under jsdom rules", async () => {
    const { container } = render(<App />);
    await expectNoAxeViolations(container);
  });

  it("tasks connect shell has no serious axe violations under jsdom rules", async () => {
    const { container } = render(<Tasks />);
    await expectNoAxeViolations(container);
  });

  it("forms connect shell has no serious axe violations under jsdom rules", async () => {
    const { container } = render(<FormBuilder onClose={close} />);
    await expectNoAxeViolations(container);
  });

  it("debugger connect shell has no serious axe violations under jsdom rules", async () => {
    const { container } = render(<DebuggerPanel onClose={close} />);
    await expectNoAxeViolations(container);
  });

  it("connections connect shell has no serious axe violations under jsdom rules", async () => {
    const { container } = render(<Connections onClose={close} />);
    await expectNoAxeViolations(container);
  });

  it("admin catalog connect shell has no serious axe violations under jsdom rules", async () => {
    const { container } = render(<AdminCatalog onClose={close} />);
    await expectNoAxeViolations(container);
  });

  it("promote connect shell has no serious axe violations under jsdom rules", async () => {
    const { container } = render(<Promote onClose={close} />);
    await expectNoAxeViolations(container);
  });

  it("prod support connect shell has no serious axe violations under jsdom rules", async () => {
    const { container } = render(<ProdSupport onClose={close} />);
    await expectNoAxeViolations(container);
  });
});
