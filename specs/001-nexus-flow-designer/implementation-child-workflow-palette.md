# Invoke Child Workflow Activity palette (TVD-18)

Status: implemented and verified against **fake HTTP** (Vitest + jsdom / Playwright
`page.route`) for Designer UX, plus **proof.v1 Temporal time-skipping** unit tests for
await/abandon child execution. This is not evidence of a real launcher path, Entra
sign-in, production providers, or graph.v1 acceptance.

## Contract choice (graph.v1 vs proof.v1)

ADR 0073 lists `child_workflow` in `GRAPH_REJECTED_KINDS`. This increment **does not
widen graph.v1**. Invoke Child Workflow stays on the existing **proof.v1** path:

| Layer | Kind / mapping |
| --- | --- |
| Designer visual | `subworkflow` |
| Wire / proof | `child_workflow` with `input_mapping.workflow_id`, `completion` (`await`\|`abandon`), optional literal `input` object |
| Runtime | Nested `NexusFlowProofV1` via Temporal `execute_child_workflow` / `start_child_workflow` + `ParentClosePolicy.ABANDON` |

Honest UX: the Activity palette disables the entry once Decision / parallel / join force
`graph.v1`, with copy that cites ADR 0073. Target workflows must be another
`workflow_id` in the same project (activated with the parent release).

## What shipped

| Surface | Change |
| --- | --- |
| Activity palette entries | `web/src/activity-palette.ts` — Invoke Child Workflow (`proofOnly`) |
| Connected Designer palette UX | `web/src/ActivityPalette.tsx` + rail shortcut in `web/src/Projects.tsx` |
| Configure | `web/src/child-workflow-editor.tsx` + helpers in `web/src/child-workflow.ts` |
| proof.v1 compile / start | `nexusflow/modules/durable_runtime/child_workflow.py`; sibling resolve in `starts.py` |
| proof.v1 interpreter | `workflow.py` `_run_child`; additive `Step.child_plan_json` (empty values omitted from Temporal journal fingerprints) |

## Temporal semantics (thin slice)

- **await**: `execute_child_workflow` with explicit `ParentClosePolicy.REQUEST_CANCEL` —
  child failure fails the parent; parent cancel requests child cancel (Temporal's unset
  default is TERMINATE; we do not rely on that).
- **abandon**: `start_child_workflow` with `ParentClosePolicy.ABANDON` — fire-and-forget;
  parent does not wait and does not cancel the child on close.
- Awaited child `ExecutionResult` is stored as a bounded JSON summary in
  `activity_outputs`; there is **no** set_data / Variables result binding yet.
- Debugger step-into of children is out of scope (child remains one parent step).

## Verification

From `web/`:

- `npx vitest run src/activity-palette.test.ts src/child-workflow.test.ts src/workflow-edit.test.ts src/project-projection.test.ts tests/ProjectsGraph.test.tsx`
- `npx playwright test e2e/graph-designer.spec.ts` (includes child-workflow insert/configure)

From repo root (proof runtime):

- `uv run pytest nexusflow/tests/runtime/test_child_workflow.py nexusflow/tests/runtime/test_preflight.py nexusflow/tests/graph_contracts/test_proof_unchanged.py -q`

Covered acceptance:

- Palette card + search keywords; insert; configure workflow / await|abandon / input;
  save `input_mapping`; disabled under graph.v1 (fake HTTP).
- proof.v1 compile embeds nested plans; await completes with summary; abandon does not
  block; child failure fails awaiting parent (Temporal time-skipping).

## Not verified / remaining

- `child_workflow` as a first-class graph.v1 kind (needs ADR 0073 change).
- Variables / expression input mapping and result binding.
- Real launcher / browser acceptance of palette-authored child workflows end-to-end.
- Nested debug step-into; compensation; custom child workflow type names outside
  `NexusFlowProofV1`.
- Wait / Retry / Variables / HTTP auth palette entries — owned by parallel agents.
