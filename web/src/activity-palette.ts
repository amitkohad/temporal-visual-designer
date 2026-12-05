/**
 * Designer Activity palette entries that are first-class insertable blocks.
 * Decision is a graph.v1 control node (ADR 0073 closed rule subset + mandatory
 * default port). Wait is a proof.v1 timer (Temporal sleep via `wait` /
 * `seconds`); ADR 0073 rejects `wait` in graph.v1 — keep it on the proof path
 * with honest UX rather than widening the graph contract.
 */

export type DesignerPaletteKind = "decision" | "wait";

export type DesignerPaletteEntry = {
  kind: DesignerPaletteKind;
  label: string;
  detail: string;
  /** Extra search tokens beyond label/kind. */
  keywords: readonly string[];
  /** Decision/fork cannot be placed inside a parallel branch body. */
  outsideParallel: boolean;
  /**
   * Wait (and future proof-only blocks) cannot run under graph.v1. Disabled when
   * the workflow already has decision/parallel/join.
   */
  proofOnly: boolean;
};

export const DESIGNER_PALETTE_ENTRIES: readonly DesignerPaletteEntry[] = [
  {
    kind: "decision",
    label: "Decision",
    detail:
      "Route on ordered closed rules with a required default branch (graph.v1).",
    keywords: ["rule", "branch", "route", "switch", "condition"],
    outsideParallel: true,
    proofOnly: false,
  },
  {
    kind: "wait",
    label: "Wait",
    detail:
      "Durable delay with Temporal timer semantics (proof.v1; duration in seconds).",
    keywords: ["timer", "delay", "sleep", "duration", "seconds"],
    outsideParallel: false,
    proofOnly: true,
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
