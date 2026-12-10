# Implementation evidence: Canvas pan, zoom, and minimap (TVD-32)

Status: implemented and verified against **Vitest/jsdom** and **Playwright Chromium
local sample** (TVD-36 space-pan / wheel zoom / Fit / minimap). Not WCAG/AT
certification or production browser acceptance.

## Scope delivered

- **Pan:** Space-drag or middle-mouse drag pans the scrollable viewport
  (grab/grabbing cursor; middle-click autoscroll suppressed).
- **Wheel zoom:** Non-passive wheel listener zooms toward the cursor
  (`ZOOM_MIN` 0.25 … `ZOOM_MAX` 1.5).
- **Zoom controls:** +/− recenter on the viewport; Fit frames **content bounds**
  (node extents + padding), not only the fixed world size.
- **Minimap:** Overview with live viewport rectangle; click pans; double-click or
  Fit button fits content. Keyboard focus/selection paths unchanged (arrow nudge,
  outline, port connectors).

Disjoint from align/distribute (TVD-30): pure math in `canvas-viewport.ts`,
minimap UI in `CanvasMinimap.tsx`; Canvas wiring is additive.

## Paths

| Path | Role |
|---|---|
| `web/src/canvas-viewport.ts` | Pure clamp/fit/zoom-toward/scroll/minimap math |
| `web/src/canvas-viewport.test.ts` | Unit coverage |
| `web/src/CanvasMinimap.tsx` | Interactive minimap |
| `web/src/Canvas.tsx` | Space/middle pan, wheel zoom, fit-to-content |
| `web/src/canvas.css` | Pan cursors + minimap chrome |
| `web/tests/CanvasPanZoom.test.tsx` | Component acceptance (jsdom) |

## Verification

```sh
cd web
npx vitest run src/canvas-viewport.test.ts tests/CanvasPanZoom.test.tsx
npx tsc --noEmit
npm run build
```

## Non-claims

- Chromium sample path (TVD-36) ≠ assistive-technology certification or
  connected-Projects production acceptance.
- Does not implement snap/align (TVD-30). Auto-layout is TVD-33
  ([implementation-canvas-auto-layout.md](./implementation-canvas-auto-layout.md)).
- Initial mount still auto-fits once; later Fit is explicit (resize no longer
  resets the author's zoom).
