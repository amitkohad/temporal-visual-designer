import { describe, expect, it } from "vitest";
import {
  DESIGNER_PALETTE_ENTRIES,
  filterPaletteEntries,
} from "./activity-palette";

describe("Designer Activity palette entries", () => {
  it("exposes HTTP, Decision, Wait, Child Workflow, and Retry as first-class palette entries", () => {
    expect(DESIGNER_PALETTE_ENTRIES.map((entry) => entry.kind)).toEqual([
      "http",
      "decision",
      "wait",
      "child_workflow",
      "retry",
    ]);
    const http = DESIGNER_PALETTE_ENTRIES.find((e) => e.kind === "http")!;
    expect(http.label).toBe("HTTP");
    expect(http.proofOnly).toBe(false);
    expect(http.detail.toLowerCase()).toContain("mock");
    const decision = DESIGNER_PALETTE_ENTRIES.find(
      (e) => e.kind === "decision",
    )!;
    expect(decision.label).toBe("Decision");
    expect(decision.outsideParallel).toBe(true);
    expect(decision.proofOnly).toBe(false);
    expect(decision.detail.toLowerCase()).toContain("default");
    const wait = DESIGNER_PALETTE_ENTRIES.find((e) => e.kind === "wait")!;
    expect(wait.label).toBe("Wait");
    expect(wait.proofOnly).toBe(true);
    expect(wait.outsideParallel).toBe(false);
    expect(wait.detail.toLowerCase()).toContain("proof");
    const child = DESIGNER_PALETTE_ENTRIES.find(
      (e) => e.kind === "child_workflow",
    )!;
    expect(child.label).toBe("Invoke Child Workflow");
    expect(child.proofOnly).toBe(true);
    expect(child.outsideParallel).toBe(false);
    expect(child.detail.toLowerCase()).toContain("proof");
    const retry = DESIGNER_PALETTE_ENTRIES.find((e) => e.kind === "retry")!;
    expect(retry.label).toBe("Retry policy");
    expect(retry.configureOnly).toBe(true);
    expect(retry.proofOnly).toBe(false);
    expect(retry.detail.toLowerCase()).toContain("policy");
  });

  it("filters by label, kind and keywords", () => {
    expect(
      filterPaletteEntries(DESIGNER_PALETTE_ENTRIES, "  Dec ").map(
        (e) => e.kind,
      ),
    ).toEqual(["decision"]);
    expect(
      filterPaletteEntries(DESIGNER_PALETTE_ENTRIES, "switch").map(
        (e) => e.kind,
      ),
    ).toEqual(["decision"]);
    expect(
      filterPaletteEntries(DESIGNER_PALETTE_ENTRIES, "timer").map(
        (e) => e.kind,
      ),
    ).toEqual(["wait"]);
    expect(
      filterPaletteEntries(DESIGNER_PALETTE_ENTRIES, "sleep").map(
        (e) => e.kind,
      ),
    ).toEqual(["wait"]);
    expect(
      filterPaletteEntries(DESIGNER_PALETTE_ENTRIES, "subworkflow").map(
        (e) => e.kind,
      ),
    ).toEqual(["child_workflow"]);
    expect(
      filterPaletteEntries(DESIGNER_PALETTE_ENTRIES, "abandon").map(
        (e) => e.kind,
      ),
    ).toEqual(["child_workflow"]);
    expect(
      filterPaletteEntries(DESIGNER_PALETTE_ENTRIES, "backoff").map(
        (e) => e.kind,
      ),
    ).toEqual(["retry"]);
    expect(
      filterPaletteEntries(DESIGNER_PALETTE_ENTRIES, "attempts").map(
        (e) => e.kind,
      ),
    ).toEqual(["retry"]);
    expect(
      filterPaletteEntries(DESIGNER_PALETTE_ENTRIES, "oauth").map(
        (e) => e.kind,
      ),
    ).toEqual(["http"]);
    expect(
      filterPaletteEntries(DESIGNER_PALETTE_ENTRIES, "bearer").map(
        (e) => e.kind,
      ),
    ).toEqual(["http"]);
    expect(filterPaletteEntries(DESIGNER_PALETTE_ENTRIES, "email")).toEqual([]);
  });
});
