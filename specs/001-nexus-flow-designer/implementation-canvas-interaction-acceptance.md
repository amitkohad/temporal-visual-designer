# Canvas interaction browser acceptance (TVD-36)

Status: verified against **Playwright Chromium** on the local sample and **fake-HTTP
Projects** path, plus existing Vitest/jsdom suites. Does **not** claim production
providers, real launcher/Temporal acceptance, or WCAG/AT certification.

## Scope covered

| Interaction | Chromium evidence | Notes |
| --- | --- | --- |
| Drag-drop insert | `web/e2e/canvas-interactions.spec.ts` “palette drag Decision…” | Fake-HTTP Projects; Escape cancel + drop-at-point |
| Move / multi-select | `web/e2e/designer.spec.ts` “shift-click multi-select…” | Local sample; edge-hit selector tightened |
| Align | `web/e2e/designer.spec.ts` “align and distribute…” + interactions “align undoes” | Local sample; Undo restores positions |
| Connect / reconnect | interactions “sample connector draft…” + “rewire Wait A…” | Sample draft/Escape/delete+undo; fake-HTTP rewire+delete |
| Pan / zoom | interactions “space-pan, wheel zoom, and minimap…” | Space-pan, wheel zoom, Fit, minimap click |
| Undo | nudge Undo/Redo; connector delete Undo; align Undo; rewire Undo | Same editor history stack (TVD-35) |

## Product fixes found by acceptance

Main had broken JSX/control-flow from the SQL Execute merge:

- `web/src/ActivityPalette.tsx` — unclosed `json_map` blocked-by-graph `<span>`
- `web/src/palette-dnd.ts` — missing `}` after `json_map` proof-only branch
- `web/src/ProjectsGraphEditors.tsx` — duplicate `operandNodes` (runtime SyntaxError)

Without these, the Designer shell did not boot; acceptance could not run.

## Verification

From `web/`:

```bash
npx vitest run src/palette-dnd.test.ts src/canvas-connect.test.ts \
  src/canvas-viewport.test.ts src/canvas-align.test.ts src/model.test.ts \
  tests/CanvasConnectors.test.tsx tests/CanvasPanZoom.test.tsx
npx playwright test e2e/canvas-interactions.spec.ts \
  e2e/designer.spec.ts -g "shift-click|align and distribute|inspector nudge"
```

## Non-claims / remaining

- Fake-HTTP ≠ signed ASGI/SQLite or live Entra Designer acceptance
- PointerEvent-dispatched Chromium gestures ≠ assistive-technology certification
- Unpaired join / missing default branch still open against the real validator
- Connected Projects Chromium for every align/pan combination remains optional follow-up
