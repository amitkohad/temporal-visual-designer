/**
 * Retry policy Activity palette entry (TVD-17).
 *
 * Configure/attach pattern: opens retry options on a selected HTTP activity.
 * Not a Temporal SDK RegisterActivity node and not a wrapper containing a child.
 */
import type { DesignerPaletteEntry } from "./activity-palette";

export const RETRY_PALETTE_ENTRY = {
  kind: "retry",
  label: "Retry policy",
  detail:
    "Attach attempts, backoff, and non-retryable errors to a selected HTTP activity (Node.policy).",
  keywords: [
    "retry",
    "attempts",
    "backoff",
    "timeout",
    "policy",
    "non-retryable",
  ],
  outsideParallel: false,
  proofOnly: false,
  /** Does not insert a node; requires a selected HTTP activity. */
  configureOnly: true,
} as const satisfies DesignerPaletteEntry;
