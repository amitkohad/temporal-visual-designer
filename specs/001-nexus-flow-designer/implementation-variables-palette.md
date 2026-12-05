# Workflow Variables Activity palette (TVD-19)

Status: implemented and verified against **fake HTTP only** (Vitest + jsdom
component tests and Python authoring-unit tests). This is not evidence of a real
backend Temporal execution of `set_data`, Entra sign-in, or production providers.

## Contract choice (graph.v1 vs proof authoring)

ADR 0073 lists `set_data` in `GRAPH_REJECTED_KINDS`. This increment **does not
widen graph.v1**. Variables reuses the foundation wire kind `set_data` (visual
`update`) on the **proof authoring** path:

| Layer | Kind / mapping |
| --- | --- |
| Designer visual | `update` with `variable` assign config |
| Wire | `set_data` with schema-typed `input_mapping` (`schema_version`, `name`, `value_type`, `source`) |
| Sources | `literal` · `input` JSON Pointer · `step` (`node_id` + JSON Pointer) — same vocabulary as `$binding` |
| Runtime | Still rejected by proof.v1 preflight and graph.v1; no execution claim |

Honest UX: the Activity palette disables Variables once Decision / parallel /
join force `graph.v1`, with copy that cites ADR 0073. Secret-like variable names
(`password`, `token`, `api_key`, …) are rejected so secrets are not authored into
history payloads.

## What shipped

| Surface | Change |
| --- | --- |
| Activity palette entries | `web/src/activity-palette.ts` — Variables searchable entry (`proofOnly`) |
| Connected Designer palette UX | `web/src/ActivityPalette.tsx` + Variables rail shortcut in `web/src/Projects.tsx` |
| Assign configure | `web/src/VariablesEditor.tsx` + `web/src/variables-edit.ts` (insert/set/parse/mapping) |
| Authoring helper (Python) | `nexusflow/modules/designer_forms/variables.py` |
| Projection / rebuild | `set_data` ↔ `update` round-trip via `variable` config |

## Verification (fake HTTP / unit)

From repo root / `web/`:

- `uv run pytest nexusflow/tests/designer_forms/test_variables.py`
- `cd web && npx vitest run src/activity-palette.test.ts src/variables-edit.test.ts src/workflow-edit.test.ts tests/ProjectsGraph.test.tsx`

Covered acceptance:

- Variables appears in the Activity catalog, is findable by assign/`set_data`
  keywords, inserts a `set_data` node, configures a schema-typed literal assign,
  and saves the mapping (`tests/ProjectsGraph.test.tsx`).
- Variables is disabled on the palette after Decision is present (graph.v1).
- Secret-like names rejected in TS and Python helpers.

## Not verified / remaining

- Runtime evaluation of `set_data` or general `$binding` in proof.v1 / graph.v1.
- New `Binding.source = "variable"`; later reads continue to use existing
  `input` / `step` bindings where those surfaces already allow them.
- Debugger general variable store / NF-T011b.
- Widening ADR 0073 to accept `set_data` in graph.v1.
- Retry / Child Workflow / HTTP connector palette entries — out of scope.
- Real Temporal / launcher acceptance (not claimed from fake HTTP).
