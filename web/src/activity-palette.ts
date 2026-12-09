/**
 * Designer Activity palette entries that are first-class insertable blocks.
 * Decision is a graph.v1 control node (ADR 0073 closed rule subset + mandatory
 * default port). Wait and Invoke Child Workflow are proof.v1 Temporal primitives
 * (timer sleep / child workflow); ADR 0073 rejects both in graph.v1 — keep them
 * on the proof path with honest UX rather than widening the graph contract.
 * Retry policy attaches to a selected HTTP activity via Node.policy (configure
 * pattern, not a wrapper). HTTP is the built-in `nexus.http.json` activity
 * (mock-first Dev; auth-header/OAuth connection kinds are connection metadata —
 * live stays opt-in, not production Entra). Blob get/put are Dev builtins
 * (`nexus.blob.get` / `nexus.blob.put`, ADR 0075) on proof.v1 only. SQL Query
 * is `nexus.sql.query` (ADR 0076) on proof.v1 only. SQL Execute is
 * `nexus.sql.execute` (ADR 0078) on proof.v1 only. JSON map is
 * `nexus.json.map` (ADR 0077) on proof.v1 only. Delay until is a calendar
 * wait (ADR 0079) distinct from duration Wait. Variables inserts
 * proof-authoring `set_data` (visual update); ADR 0073 rejects set_data in
 * graph.v1.
 */

import { RETRY_PALETTE_ENTRY } from "./retry-palette";

export type DesignerPaletteKind =
  | "decision"
  | "wait"
  | "delay_until"
  | "http"
  | "sql"
  | "sql_execute"
  | "json_map"
  | "blob_get"
  | "blob_put"
  | "child_workflow"
  | "retry"
  | "variables";

export type DesignerPaletteEntry = {
  kind: DesignerPaletteKind;
  label: string;
  detail: string;
  /** Extra search tokens beyond label/kind. */
  keywords: readonly string[];
  /** Decision/fork cannot be placed inside a parallel branch body. */
  outsideParallel: boolean;
  /**
   * Wait / child workflow / Variables / Blob / SQL (and future proof-only blocks)
   * cannot run under graph.v1. Disabled when the workflow already has
   * decision/parallel/join.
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
    kind: "http",
    label: "HTTP",
    detail:
      "HTTP JSON request against a Dev mock fixture (auth-header/OAuth connections supported; live opt-in only).",
    keywords: [
      "http",
      "json",
      "api",
      "rest",
      "oauth",
      "auth",
      "bearer",
      "mock",
      "nexus.http.json",
    ],
    outsideParallel: false,
    proofOnly: false,
  },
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
    kind: "sql",
    label: "SQL Query",
    detail:
      "Parameterized READ query against a Dev SQL mock fixture (proof.v1; not graph.v1).",
    keywords: ["sql", "query", "select", "database", "mock", "nexus.sql.query"],
    outsideParallel: false,
    proofOnly: true,
  },
  {
    kind: "sql_execute",
    label: "SQL Execute",
    detail:
      "Parameterized write or DDL-safe execute against a Dev SQL mock fixture (proof.v1; not graph.v1).",
    keywords: [
      "sql",
      "execute",
      "insert",
      "update",
      "ddl",
      "database",
      "mock",
      "nexus.sql.execute",
    ],
    outsideParallel: false,
    proofOnly: true,
  },
  {
    kind: "json_map",
    label: "JSON map",
    detail:
      "Select, rename, and map JSON Pointer fields into a new object (pure transform; proof.v1).",
    keywords: [
      "json",
      "map",
      "transform",
      "pointer",
      "rename",
      "fields",
      "mock",
      "nexus.json.map",
    ],
    outsideParallel: false,
    proofOnly: true,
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
    kind: "delay_until",
    label: "Delay until",
    detail:
      "Wait until a wall-clock datetime in an IANA timezone (proof.v1 calendar wait).",
    keywords: [
      "calendar",
      "datetime",
      "until",
      "timezone",
      "schedule",
      "wall-clock",
      "iana",
    ],
    outsideParallel: false,
    proofOnly: true,
  },
  {
    kind: "blob_get",
    label: "Blob get",
    detail:
      "Download one object by key from a Dev mock fixture (summary output; proof.v1).",
    keywords: [
      "blob",
      "file",
      "download",
      "get",
      "storage",
      "object",
      "mock",
      "nexus.blob.get",
    ],
    outsideParallel: false,
    proofOnly: true,
  },
  {
    kind: "blob_put",
    label: "Blob put",
    detail:
      "Upload one object by key to a Dev mock fixture (digest/size pin; proof.v1).",
    keywords: [
      "blob",
      "file",
      "upload",
      "put",
      "storage",
      "object",
      "mock",
      "nexus.blob.put",
    ],
    outsideParallel: false,
    proofOnly: true,
  },
  {
    kind: "child_workflow",
    label: "Invoke Child Workflow",
    detail:
      "Start a same-project workflow as a Temporal child (proof.v1; await or abandon).",
    keywords: ["child", "subworkflow", "nested", "invoke", "await", "abandon"],
    outsideParallel: false,
    proofOnly: true,
  },
  {
    kind: "variables",
    label: "Variables",
    detail:
      "Declare a schema-typed workflow variable and assign from a literal or prior input/step (set_data; proof authoring).",
    keywords: [
      "variable",
      "assign",
      "set_data",
      "set data",
      "update",
      "binding",
      "literal",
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
