# Implementation evidence: Canvas auto layout (TVD-33)

Status: implemented and verified against **Vitest/jsdom only**. Not Chromium UX
sign-off, WCAG/AT certification, or production-provider acceptance.

## Scope delivered

- **One-click hierarchical / layered layout** via pure `autoLayoutDocument`:
  longest-path ranks, barycenter ordering, parallel fork → branch columns → join
  re-pack, and decision port-order column spread (including when branch heads sit
  on different ranks).
- **Positions only:** edges, ids, kinds, and node payloads are unchanged.
- **UI:** Canvas control **Auto layout** (optional `onAutoLayout` prop). Local
  sample (`App.tsx`) and connected Designer (`Projects.tsx`) apply the result
  through existing `replace` / `replaceDocument` → `editorReducer` history
  (TVD-35 unified the Projects path onto the same stack).
- **Undo path:** Apply pushes prior document into editor `past` as **one**
  history entry. Existing Undo restores previous positions in both App and
  Projects. No dedicated layout-undo subsystem.

Disjoint from align/distribute (TVD-30): no edits to `canvas-align.ts` /
`CanvasAlignControls`. Pan/zoom and palette drag-drop are untouched beyond the
optional Canvas prop hook.

## Paths

| Path | Role |
|---|---|
| `web/src/canvas-auto-layout.ts` | Pure layered layout |
| `web/src/canvas-auto-layout.test.ts` | Linear / decision / parallel / topology unit coverage |
| `web/tests/CanvasAutoLayout.test.tsx` | Control visibility + history undo via `replace` |
| `web/src/Canvas.tsx` | Optional Auto layout control + a11y help copy |
| `web/src/App.tsx` | Local sample apply via `replace` |
| `web/src/Projects.tsx` | Connected Designer apply via `replaceDocument` |

## Verification

```sh
cd web
npx vitest run src/canvas-auto-layout.test.ts tests/CanvasAutoLayout.test.tsx
npx tsc --noEmit
npm run build
```

## Non-claims

- jsdom layout math ≠ Playwright Chromium or assistive-technology certification.
- Does not implement snap/align (TVD-30), a new undo stack (TVD-35), or live
  drag guides.
- Nested / cyclic graphs get a best-effort longest-path layout; exotic cycles are
  not certified.
