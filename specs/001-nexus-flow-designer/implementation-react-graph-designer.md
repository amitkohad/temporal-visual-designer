# React graph.v1 Designer (MVP thin slice: F03-T004d/e, F03-T007e, F03-T008e)

Status: implemented and verified against **fake HTTP** (Vitest + jsdom / Playwright `page.route`)
and against the **real local launcher** for the remaining MVP thin-slice leftovers (TVD-47:
`web/e2e-live/designer-real-api.spec.ts` on `nexusflow-local serve --ui`, real SQLite + Temporal,
dev-mode token and mock connector only). Still not Entra sign-in or production providers.
Contract source: ADR 0073 and the frozen `web/src/graph-contract.ts`; golden fixtures:
`nexusflow/tests/fixtures/mvp_slice/`.

## What was built

| Task | Slice | Code |
| --- | --- | --- |
| F03-T004d | HTTP activity node: insert, `ConnectionPicker` + Dev mock-fixture list, fixture digest, method, path, JSON body; no secrets or live mode accepted | `web/src/ProjectsGraphEditors.tsx` (`HttpStepEditor`), `web/src/workflow-edit-wire.ts`, `web/src/workflow-edit-graph.ts` |
| F03-T004e | Rule decision editor (1-8 rules, mandatory default branch, retarget), parallel fork/join insertion with 2-8 branches, approval `on_reject`, branch layout, managed-task assignee editor | `ProjectsGraphEditors.tsx` (`ApprovalAssigneesEditor`), `workflow-edit-graph.ts` (`setApprovalAssignees`), `workflow-edit.ts`, `project-projection.ts`, `Canvas.tsx` |
| TVD-15 / F03-T004e palette | Decision as first-class Activity palette entry (search → insert → configure) | `activity-palette.ts`, `ActivityPalette.tsx`, `Projects.tsx`, [implementation-decision-palette.md](./implementation-decision-palette.md) |
| TVD-21 / F08-T03b | HTTP Activity palette entry + auth_header/OAuth connection kinds (mock-first; not Entra) | [implementation-http-auth-oauth.md](./implementation-http-auth-oauth.md) |
| TVD-16 / F03-T004e palette | Wait as first-class Activity palette entry (proof.v1 timer duration; graph.v1 rejected honestly) | `activity-palette.ts`, `ActivityPalette.tsx`, `WaitDurationEditor`, [implementation-wait-palette.md](./implementation-wait-palette.md) |
| TVD-17 / F03-T004e palette | Retry policy attach on selected HTTP activity (`Node.policy`; configure pattern, not wrapper) | `retry-palette.ts`, `RetryPolicyEditor.tsx`, [implementation-retry-palette.md](./implementation-retry-palette.md) |
| TVD-18 / F03-T004e palette | Invoke Child Workflow as first-class Activity palette entry (proof.v1 await/abandon; graph.v1 rejected honestly) | `child-workflow.ts`, `child-workflow-editor.tsx`, proof `child_workflow.py`, [implementation-child-workflow-palette.md](./implementation-child-workflow-palette.md) |
| TVD-19 / F03-T004e palette | Variables as Activity palette entry (`set_data` / schema-typed assign; graph.v1 rejected honestly) | `variables-edit.ts`, `VariablesEditor.tsx`, [implementation-variables-palette.md](./implementation-variables-palette.md) |
| TVD-28 / F03-T004e canvas | Drag Activity palette cards onto the custom canvas (ghost, valid/invalid targets, Escape cancel, click fallback) | `palette-dnd.ts`, `PaletteDragLayer.tsx`, [implementation-palette-drag-drop.md](./implementation-palette-drag-drop.md) |
| TVD-31 / canvas connectors | Port-to-port draw, auto-connect near valid neighbors, rewire, delete; decision/fork/join rules | `canvas-connect.ts`, `CanvasConnectLayer.tsx`, [implementation-react-canvas-connectors.md](./implementation-react-canvas-connectors.md) |
| TVD-29 / canvas free move | Shift-click/marquee multi-select, drag reposition with live edge preview, keyboard nudge | `canvas-selection.ts`, `Canvas.tsx`, [implementation-canvas-free-move.md](./implementation-canvas-free-move.md) |
| TVD-32 / pan zoom minimap | Space/middle pan, wheel zoom, fit-to-content, interactive minimap | `canvas-viewport.ts`, `CanvasMinimap.tsx`, [implementation-canvas-pan-zoom.md](./implementation-canvas-pan-zoom.md) |
| TVD-30 / canvas align | Align left/center/right and top/middle/bottom; horizontal/vertical distribute; optional snap-to-grid | `canvas-align.ts`, `CanvasAlignControls.tsx`, `placeMany`, [implementation-canvas-align-distribute.md](./implementation-canvas-align-distribute.md) |
| TVD-33 / canvas auto layout | One-click hierarchical/layered layout preserving branches and fork/join; apply via editor history | `canvas-auto-layout.ts`, [implementation-canvas-auto-layout.md](./implementation-canvas-auto-layout.md) |
| TVD-34 / canvas copy paste | Copy/paste/duplicate selection with remapped ids and local edges; proof-only paste blocked under graph.v1 | `canvas-clipboard.ts`, [implementation-canvas-copy-paste.md](./implementation-canvas-copy-paste.md) |
| TVD-35 / canvas undo | Insert/delete/move/connect/disconnect/align/`placeMany`/auto-layout `replace` on one `editorReducer` history; save clears past | [implementation-canvas-undo-redo.md](./implementation-canvas-undo-redo.md) |
| F03-T007e | Component and mocked-HTTP Chromium acceptance | `web/src/workflow-edit-graph.test.ts`, `web/tests/ProjectsGraph.test.tsx`, `web/e2e/graph-designer.spec.ts` |
| F03-T008e | Runtime resolution (`graph.v1` vs `proof.v1`), activation with the resolved runtime, run deep-link, per-node progress overlay from `GET .../executions/{id}/progress` | `web/src/release-api.ts`, `web/src/ReleaseControls.tsx`, `web/src/Projects.tsx`, `web/src/Canvas.tsx` |

Design notes:

- `graph.v1` wire kinds map to visual kinds `http`, `decision`, `parallel`, `join`, `approval`.
  Edge `label` is the wire `source_port` for decision/parallel sources; `targetPort` is used only for
  join targets. `rebuildWorkflowFromDocument` preserves unknown `input_mapping` keys, so content the
  backend should reject (for example an extra `headers` key) is still flagged by validation rather
  than silently dropped.
- Executable saves also declare the built-in `nexus.http.json` in `content.activity_refs` when a
  workflow uses it, matching the golden project.
- Content the Designer cannot represent (custom activity refs, `loop`, non-empty `error_routes`)
  fails closed with `invalid_response`; authoring mistakes the backend owns (bad pointer, scalar `in`,
  missing default branch, unpaired join, live mode) still open so validation can point at them.
- `ReleaseControls` derives the runtime from the project head before publishing and blocks with a
  conflict if the head moved. It sends the runtime on activation and polls progress for `graph.v1`
  runs, handing the latest snapshot to the Designer through `publishRunProgress` /
  `subscribeRunProgress`. This needs no `App.tsx` change.
- Validation issues with `/workflows/i/nodes/j/...` paths get a "Show <step>" jump and an issue badge
  on the canvas node. Selecting a node no longer clears the issue list.
- All labels, descriptions, ports, pointers and literals are rendered as React text; node state
  badges and the run overlay are text as well.

## Verification (fake HTTP)

Run from `web/`:

- `npx tsc --noEmit` and `npm run build`
- `npx vitest run`: 30 files, 287 tests (new: `workflow-edit-graph.test.ts`,
  `tests/ProjectsGraph.test.tsx`, additions to `release-api.test.ts` and
  `tests/ReleaseControls.test.tsx`)
- `npx playwright test e2e/graph-designer.spec.ts e2e/release-controls.spec.ts`

Evidence mapping:

- F03-A01 subset: golden `mvp-slice` workflow round-trips unchanged through projection and rebuild
  (`workflow-edit-graph.test.ts`); insert HTTP / decision / fork-join, save, reload keeps node ids
  (`tests/ProjectsGraph.test.tsx`, `e2e/graph-designer.spec.ts`).
- F03-A05 subset: hostile labels, descriptions and rule pointers render inertly
  (`tests/ProjectsGraph.test.tsx` "malicious content renders inert", `e2e/graph-designer.spec.ts`).
- F03-A06 subset: 409 and 503 saves keep edits and retry with the identical body
  (`tests/ProjectsGraph.test.tsx` "conflict and retry keep graph edits").
- F02-A02/A03 on the browser path, fake client only: lost publish response retried with the same
  key yields one release; conflict and retry behavior of the pre-existing publish/activate flow is retained
  (`tests/ReleaseControls.test.tsx`, `src/release-api.test.ts`).
- Validate, publish, activate with `graph.v1`, start, progress overlay and Tasks deep link through
  fake routes: `e2e/graph-designer.spec.ts`. Walkthrough video of that test:
  `graph-designer-author-publish-run-overlay.webm` (PR attachment).

## Real launcher leftovers (TVD-47)

Run from `web/` after `npm run build` (Temporal CLI on PATH; see [local guide](../../docs/local-development.md#mvp-slice-acceptance-tests)):

- `npm run test:e2e:live -- e2e-live/designer-real-api.spec.ts`

Evidence mapping (dev-mode token / mock connector only):

- F03-T004d: unconfigured HTTP under a Decision (graph.v1) → real located issues, Show-jump, publish
  blocked (`designer-real-api.spec.ts` F03-T004d).
- F03-T004e: seeded `missing-default-branch` / `unpaired-join` fixtures → `missing_default_branch` /
  `unmatched_join` from the real validator; publish blocked; assignee editor replaces
  `pending-assignment` on parallel-branch approvals.
- F03-T007e: the same live suite exercises browser → real API for validation/publish/conflict/
  fork-join (malicious-label / keyboard insertion remain on fake HTTP under this file's earlier
  section). Remaining F03-A01–A09 stays under F03-T007b.
- F03-T008e: concurrent API PUT bumps head; Publish hits `resolveRuntime` conflict on the live API.
- NF-T016d-c: author parallel fork/join from the canvas, configure audit HTTP, run through approve to
  overlay `completed`. New approvals send API-normalized `activity_ref` / `policy` /
  `maximum_iterations` nulls so save acknowledgement matches.

## Not verified / remaining

- Full F03-A01–A09 browser/security surface (F03-T007b); Entra / production providers; WCAG/AT.
- Runtime selection follows ADR 0073 section 2: `graph.v1` only for workflows with a decision,
  parallel or join node; a workflow with only the built-in HTTP activity stays `proof.v1`
  (`web/src/workflow-edit-graph.test.ts` "inserts an HTTP step ..." asserts this).
- NF-T016d-d dedicated CI job and committed video artifact remain open.
