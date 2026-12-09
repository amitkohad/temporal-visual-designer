# Multi-select drag sync (TVD-39)

Post-merge Bugbot follow-up for TVD-29 free move / multi-select (rebased on
`main` including TVD-30 align/distribute). Verified with **Vitest only** (unit +
jsdom Projects). Not production-provider or full browser acceptance.

## Fixes

| Issue | Change |
| --- | --- |
| Drag selection out of sync | `Canvas` pointer-up after a move calls `onSelect` / `onSelectMany` for the dragged id set; `moveMany` commits selection to the moved ids |
| Stale multi-select after palette/graph edits | `Projects.replaceDocument` and `model` `replace` reset `selectedIds` to the focus node |
| Connector edge-hit overlays stealing clicks | `.canvas-connect-layer` z-index lowered under nodes (was 6, now 1) so node buttons receive clicks/e2e selection |

Out of scope (unchanged): copy/paste, undo semantics beyond existing history commits.

## Verification

```bash
cd web && npx tsc --noEmit
cd web && npx vitest run src/model.test.ts src/workflow-edit.test.ts tests/ProjectsGraph.test.tsx
```

Results (this branch, Vitest/jsdom only — not production-provider or headed browser):

- `tsc --noEmit`: clean
- New / targeted cases: subset drag selection sync (`moveMany`), `replace` /
  `replaceDocument` reset multi-select, Projects graph insert clears prior
  multi-pressed nodes — **pass**
- Full command above: **80 passed, 1 failed**
- Pre-existing on `origin/main` (confirmed by stashing this branch’s changes and
  re-running): `inserts HTTP, decision and parallel steps with Enter and Space`
  fails at Space → “Decision rules” after focusing Insert Decision. Not caused
  by this PR; not a click/edge-hit regression. Out of scope for TVD-39 (no
  copy/paste/undo expansion).
