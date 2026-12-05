import { describe, expect, it } from "vitest";
import {
  DESIGNER_PALETTE_ENTRIES,
  filterPaletteEntries,
} from "./activity-palette";

describe("Designer Activity palette entries", () => {
  it("exposes Decision, Wait and Invoke Child Workflow as first-class palette entries", () => {
    expect(DESIGNER_PALETTE_ENTRIES.map((entry) => entry.kind)).toEqual([
      "decision",
      "wait",
      "child_workflow",
    ]);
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
    expect(filterPaletteEntries(DESIGNER_PALETTE_ENTRIES, "email")).toEqual([]);
  });
});
