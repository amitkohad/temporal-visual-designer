# Canvas free move and multi-select (TVD-29)

Merged via #111 onto `main` after TVD-28 (palette drag-drop) and TVD-31
(connectors). Shared `Canvas.tsx` / `Projects.tsx` / `model.ts` surfaces keep
palette drop highlights, connector layer, and multi-select move additive.

## Scope delivered

- Shift-click toggle and marquee multi-select on the Designer canvas
- Drag reposition of the selection with live edge/label updates (preview offsets; one history commit on drop)
- Keyboard nudge (and inspector move buttons) apply to the whole selection
- Layout positions continue to persist through the existing revision-safe layout save path (`projectContentForSave` / `expected_revision`)

Pure helpers live in `web/src/canvas-selection.ts`.

## Verification

- Vitest (post-rebase coexistence slice): `canvas-selection`, `model`,
  `canvas-connect`, `palette-dnd`, `CanvasConnectors`, `App`, `ProjectsGraph`
  — **101 passed**
- Playwright Chromium designer suite on the feature branch included
  shift-click multi-select / drag group move / edge-id retention / arrow nudge
  (counts are branch-local; re-measure after further canvas changes)
- Does **not** claim full WCAG/AT certification, snap/align (TVD-30), or
  production-provider acceptance
