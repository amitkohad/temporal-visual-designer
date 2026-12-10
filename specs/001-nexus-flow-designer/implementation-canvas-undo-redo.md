# Canvas undo/redo (TVD-35)

Status: implemented and verified against **local sample + Vitest / Playwright
Chromium** only. Does **not** claim WCAG/AT certification, production providers,
or real-launcher connected-Designer acceptance beyond mocked-HTTP Projects tests.

## What was built

| Concern | Code |
| --- | --- |
| Single document history stack (`past` / `future`, limit 50) | `web/src/model.ts` `editorReducer` + exported `HISTORY_LIMIT` |
| Move / multi-move / insert / edit / placeMany / undo / redo | `EditorAction` → private `commit()` |
| Topology/connector/graph helpers, auto-layout Apply | Projects `replaceDocument` → `edit({ type: "replace", … })` (same reducer; resets multi-select per TVD-39) |
| Align / distribute / snap (one step) | `placeMany` (TVD-30) |
| Auto-layout Apply (one step) | `replace` with `autoLayoutDocument` result (TVD-33) |
| Copy / paste / duplicate | Already `edit({ type: "replace", selectedIds })` (TVD-34) |
| Save / open / create clears authoring history | Projects `adopt()` resets `past`/`future` |
| Pending property drafts cleared on undo/redo | Projects `edit()` + sample `history()` |

Removed the parallel `commitDocument` writer in `workflow-edit.ts` so Projects
and the sample share one history implementation.

## Verification

From `web/`:

```bash
npx vitest run src/model.test.ts src/canvas-align.test.ts src/canvas-auto-layout.test.ts tests/CanvasAutoLayout.test.tsx tests/ProjectsHistory.test.tsx
npx playwright test e2e/designer.spec.ts -g "inspector nudge undoes"
```

Evidence covered:

- Reducer undo of insert, move, moveMany, placeMany, connect/disconnect/delete via `replace`
- Align `placeMany` undoes to the prior document snapshot
- Auto-layout `replace` undoes prior positions (TVD-33 component test + shared stack)
- Connected Projects: insert/delete/move undo; save clears Undo/Redo
- Chromium sample: inspector nudge Undo/Redo restores node `style.left`

## Not verified / remaining

- TVD-36 adds Chromium connect delete/rewire undo and align undo on sample /
  fake-HTTP Projects; not every connected-Projects gesture matrix
- Live Entra / production-provider Designer undo
- Assistive-technology certification
