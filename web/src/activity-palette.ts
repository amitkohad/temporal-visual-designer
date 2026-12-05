/**
 * Designer Activity palette entries that are first-class insertable blocks.
 * Decision is a graph.v1 control node (ADR 0073 closed rule subset + mandatory
 * default port), not a Temporal Activity catalog descriptor — it still belongs
 * on the authoring palette so branching is not a diagram-only hack.
 */

export type DesignerPaletteKind = "decision";

export type DesignerPaletteEntry = {
  kind: DesignerPaletteKind;
  label: string;
  detail: string;
  /** Extra search tokens beyond label/kind. */
  keywords: readonly string[];
  /** Decision/fork cannot be placed inside a parallel branch body. */
  outsideParallel: boolean;
};

export const DESIGNER_PALETTE_ENTRIES: readonly DesignerPaletteEntry[] = [
  {
    kind: "decision",
    label: "Decision",
    detail:
      "Route on ordered closed rules with a required default branch (graph.v1).",
    keywords: ["rule", "branch", "route", "switch", "condition"],
    outsideParallel: true,
  },
];

export function filterPaletteEntries(
  entries: readonly DesignerPaletteEntry[],
  query: string,
): DesignerPaletteEntry[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [...entries];
  return entries.filter((entry) => {
    const haystack = [entry.label, entry.kind, entry.detail, ...entry.keywords]
      .join(" ")
      .toLowerCase();
    return haystack.includes(needle);
  });
}
