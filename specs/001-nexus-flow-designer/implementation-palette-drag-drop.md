# Activity palette drag-and-drop (TVD-28)

Status: implemented and verified against **fake HTTP / jsdom only** (Vitest unit +
Projects component tests). Not React Flow — the Designer canvas is the existing
custom SVG/`Canvas.tsx` surface; no new canvas library was added. This slice does
**not** claim real-launcher, Entra, or production-provider acceptance.

## What was built

| Concern | Code |
| --- | --- |
| Drop-target resolution (hit/snap, valid/invalid, Escape-cancel session helpers) | `web/src/palette-dnd.ts` |
| Ghost preview + window pointer/Escape listeners | `web/src/PaletteDragLayer.tsx`, `web/src/palette-dnd.css` |
| Palette cards: pointer-drag start; click-to-insert kept | `web/src/ActivityPalette.tsx` |
| Drop commit at world point; highlight wiring | `web/src/Projects.tsx` (thin) |
| Canvas zoom attribute + drop highlight classes only | `web/src/Canvas.tsx` (minimal shared surface) |

Behaviors:

- Drag an Activity palette card; after a small movement threshold a ghost follows the pointer.
- Over the canvas, the nearest insert/configure target is highlighted as valid or invalid
  (Decision inside parallel branches; proof-only Wait / Child Workflow / Variables under
  graph.v1; Retry only on HTTP).
- Drop inserts after the resolved target and places the new node at the drop coordinates
  (clamped). Retry drop selects the HTTP step and opens configure.
- Escape (or window blur) cancels the drag. Click-to-insert remains the accessible fallback.

## Disjoint paths

Owned new files: `palette-dnd.ts`, `palette-dnd.test.ts`, `PaletteDragLayer.tsx`,
`palette-dnd.css`, this evidence doc. Sibling TVD-29 (move/select) and TVD-31 (connectors)
keep primary ownership of deeper `Canvas.tsx` interaction; this PR only adds optional
highlight props and `data-canvas-zoom`.

## Verification (fake HTTP)

From `web/`:

```bash
npx vitest run src/palette-dnd.test.ts src/activity-palette.test.ts tests/ProjectsGraph.test.tsx
```

Evidence:

- Unit: valid/invalid Decision / Wait / Retry targets and placement clamp (`palette-dnd.test.ts`).
- Component: drag Decision → Escape cancel; drag Decision onto Start → insert at drop point
  and open Decision rules (`ProjectsGraph.test.tsx` "drags Decision from the Activity palette…").
- Click-to-insert Decision / Wait / Child Workflow / Retry paths remain covered by existing
  palette tests in the same file.

## Not verified / remaining

- Playwright Chromium pointer drag path (jsdom component coverage only for the new gesture).
- Free move / multi-select (TVD-29), connectors (TVD-31), align/distribute (TVD-30).
- HTTP and Variables drop commits are wired after TVD-21/TVD-19 palette entries.
- Real Temporal / launcher browser acceptance of drag-authored graphs.
