# Canvas copy, paste, and duplicate (TVD-34)

Branch `feature/canvas-copy-paste-duplicate-e0b2` from latest `origin/main`.

## Scope delivered

- Copy selected mid-chain nodes into an in-memory clipboard; only **local** edges
  (both ends in the selection) are kept
- Paste remaps node/edge ids, applies a visible offset (`PASTE_OFFSET` 48×48),
  clamps to layout bounds, and selects the clones
- Duplicate is copy+paste in one undoable `replace`
- Blocked illegal pastes / copies:
  - start/end cannot be copied
  - incomplete parallel fork/join scaffolds
  - proof-only kinds (`timer` / `subworkflow` / `update`) into a graph.v1 workflow
  - over the 50-node / 200-edge limits
- Wired in the sample workspace and connected Projects UI (Clipboard buttons +
  Ctrl/Cmd+C / V / D when not typing in a field)

Pure helpers: `web/src/canvas-clipboard.ts`. Leaves TVD-39 (multi-select drag
sync) untouched.

## Verification

- Local after rebase onto TVD-30 (`placeMany` / align controls coexist):
  `canvas-clipboard`, `model`, `canvas-align`, `App` — **77 passed**
- Does **not** claim system clipboard integration, WCAG/AT certification,
  Playwright click acceptance (connector edge-hit overlays still intercept
  node clicks on main), or auto-rewire of external edges after paste
