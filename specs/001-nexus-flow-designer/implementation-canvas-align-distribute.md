# Canvas align and distribute (TVD-30)

Status: implemented and verified against **local sample + Vitest / Playwright
Chromium** only. Does **not** claim WCAG/AT certification, production providers,
or real-launcher connected-Designer acceptance.

## What was built

| Concern | Code |
| --- | --- |
| Align left/center/right, top/middle/bottom; horizontal/vertical distribute; snap-to-grid | `web/src/canvas-align.ts` |
| Inspector controls | `web/src/CanvasAlignControls.tsx`, `web/src/canvas-align.css` |
| Atomic absolute placement (one undo) | `placeMany` in `web/src/model.ts` |
| Wiring | `web/src/App.tsx` (local sample), `web/src/Projects.tsx` (connected) |

Behaviors:

- Multi-selection (≥2) can align to the selection bounding box (edge-aware via node radii).
- Multi-selection (≥3) can distribute evenly between the extremes on an axis.
- Optional snap-to-grid (24px, matching the dotted canvas) for the current selection.
- Palette drag-drop (TVD-28) and connector drawing (TVD-31) are untouched; free-move
  helpers in `canvas-selection.ts` are untouched.

## Verification

From `web/`:

```bash
npx vitest run src/canvas-align.test.ts src/model.test.ts
npx playwright test e2e/designer.spec.ts -g "align and distribute"
```

Also: full designer e2e suite and broader vitest when CI runs. The Chromium align
case multi-selects via marquee (modifier shift-click against connector ports is
separately flaky and owned by free-move/connectors, not this slice).

## Not verified / remaining

- Snap-to-guides while dragging (deferred; snap is a cheap command, not live drag guides).
- Connected Projects Chromium path for align (local sample e2e covers the gesture).
- Live snap-to-guides while dragging remain deferred.
