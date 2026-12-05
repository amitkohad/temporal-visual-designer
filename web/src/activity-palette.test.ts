import { describe, expect, it } from "vitest";
import {
  DESIGNER_PALETTE_ENTRIES,
  filterPaletteEntries,
} from "./activity-palette";

describe("Designer Activity palette entries", () => {
  it("exposes Decision as a first-class palette entry", () => {
    expect(DESIGNER_PALETTE_ENTRIES.map((entry) => entry.kind)).toEqual([
      "decision",
    ]);
    const decision = DESIGNER_PALETTE_ENTRIES[0];
    expect(decision.label).toBe("Decision");
    expect(decision.outsideParallel).toBe(true);
    expect(decision.detail.toLowerCase()).toContain("default");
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
    expect(filterPaletteEntries(DESIGNER_PALETTE_ENTRIES, "email")).toEqual([]);
  });
});
