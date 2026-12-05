/**
 * Designer Activity palette entries that are first-class insertable blocks.
 * Decision is a graph.v1 control node (ADR 0073 closed rule subset + mandatory
 * default port). Wait and Invoke Child Workflow are proof.v1 Temporal primitives
 * (timer sleep / child workflow); ADR 0073 rejects both in graph.v1 — keep them
 * on the proof path with honest UX rather than widening the graph contract.
 * Retry policy attaches to a selected HTTP activity via Node.policy (configure
 * pattern, not a wrapper).
 */

import { RETRY_PALETTE_ENTRY } from "./retry-palette";

export type DesignerPaletteKind =
  | "decision"
  | "wait"
  | "child_workflow"
  | "retry";

export type DesignerPaletteEntry = {
  kind: DesignerPaletteKind;
  label: string;
  detail: string;
  /** Extra search tokens beyond label/kind. */
  keywords: readonly string[];
  /** Decision/fork cannot be placed inside a parallel branch body. */
  outsideParallel: boolean;
  /**
   * Wait / child workflow (and future proof-only blocks) cannot run under
   * graph.v1. Disabled when the workflow already has decision/parallel/join.
   */
  proofOnly: boolean;
  /**
   * Configure-only entries (Retry) attach options to the selected step instead of
   * inserting a new node. They do not require a single-outgoing insert point.
   */
  configureOnly?: boolean;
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
  {
    kind: "child_workflow",
    label: "Invoke Child Workflow",
    detail:
      "Start a same-project workflow as a Temporal child (proof.v1; await or abandon).",
    keywords: [
      "child",
      "subworkflow",
      "nested",
      "invoke",
      "await",
      "abandon",
    ],
    outsideParallel: false,
    proofOnly: true,
  },
  RETRY_PALETTE_ENTRY,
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
