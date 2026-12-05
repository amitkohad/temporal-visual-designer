# Canvas free move and multi-select (TVD-29)

Branch `feature/canvas-free-move-multi-select-e0b2` from latest `origin/main`.

## Scope delivered

- Shift-click toggle and marquee multi-select on the Designer canvas
- Drag reposition of the selection with live edge/label updates (preview offsets; one history commit on drop)
- Keyboard nudge (and inspector move buttons) apply to the whole selection
- Layout positions continue to persist through the existing revision-safe layout save path (`projectContentForSave` / `expected_revision`)

Disjoint from palette drag-drop (TVD-28) and connector drawing (TVD-31). Shared touch points (`Canvas.tsx`, `Projects.tsx`, `model.ts`) kept additive; pure helpers live in `web/src/canvas-selection.ts`.

## Verification

- Vitest: **347 passed** (includes model multi-select/`moveMany`, canvas geometry helpers, layout-only save of moved positions, App suite)
- Playwright Chromium designer suite: **6 passed** (shift-click multi-select, drag group move, edge ids retained, arrow nudge, prior authoring cases)
- Does **not** claim full WCAG/AT certification, snap/align (TVD-30), or connector authoring
