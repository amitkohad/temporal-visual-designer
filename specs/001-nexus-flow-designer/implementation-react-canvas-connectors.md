# Implementation evidence: Designer canvas connectors (TVD-31)

Status: implemented and verified against **fake/jsdom tests** and **Playwright
Chromium** (TVD-36 sample draft/Escape/delete+undo and fake-HTTP Wait rewire/delete).
Nothing here is evidence of a real backend, Temporal execution, Entra sign-in, or
production providers. Sibling canvas tasks (TVD-28 drag-drop, TVD-29 free
move/multi-select) own separate writable surfaces; this change keeps connect
logic in dedicated modules and an optional Canvas `connectors` prop.

## Scope delivered

- Manual port-to-port drawing: drag from an output port; drop on / near a valid
  input (orthogonal/bezier routing remains the existing Canvas `connection()`
  paths).
- Auto-connect: within `AUTO_CONNECT_RADIUS` (48px) of a valid neighbor input,
  the draft snaps and completes on pointer up.
- Cancel: Escape clears an in-progress draft; releasing away from a valid
  neighbor cancels quietly (no `onConnectError`).
- Rewire: dragging from an already-wired output (or the selected edge endpoint)
  retargets that connector.
- Delete: select a connector (edge hit target) and press Delete/Backspace when
  allowed.
- Graph rules enforced in pure helpers: single predecessor on non-join steps,
  one edge per source port, decision branch ports stay editor-owned (no delete),
  fork branch connectors stay fork-editor-owned, no jumps into parallel blocks,
  orphan-target protection on rewire/delete, 200-edge cap.

## Paths

| Path | Role |
|---|---|
| `web/src/canvas-connect.ts` | Pure connect / rewire / delete / nearest-port |
| `web/src/canvas-connect.test.ts` | Unit coverage for ports and graph rules |
| `web/src/CanvasConnectLayer.tsx` | Port handles, draft stroke, edge hit/endpoints |
| `web/src/Canvas.tsx` | Optional `connectors` prop + Delete key |
| `web/src/canvas.css` | Port / draft / endpoint styles |
| `web/src/model.ts` | `replace` editor action for shared undo history (sample + Projects) |
| `web/src/Projects.tsx` / `web/src/App.tsx` | Wire connectors into Designer + sample via `replace` / `onDocumentEdit` |
| `web/tests/CanvasConnectors.test.tsx` | Component gesture + delete acceptance |

## Verification

```sh
cd web
npx vitest run src/canvas-connect.test.ts src/model.test.ts tests/CanvasConnectors.test.tsx
npx tsc --noEmit
npm run build
```

## Non-claims

- Chromium coverage (TVD-36) is sample + fake-HTTP only — not Figma acceptance,
  assistive-technology certification, or production providers.
- Client-side graph guards ≠ real F03-T002c validator / publish blocking.
- No change to palette drag-drop (TVD-28) or multi-select move (TVD-29) beyond
  sharing Canvas with an additive optional prop.
- Decision/fork branch topology edits remain in their property editors; connectors
  rewire targets but do not remove required decision/fork ports.
