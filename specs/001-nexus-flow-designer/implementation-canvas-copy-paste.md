# Canvas copy, paste, and duplicate (TVD-34)

Rebased onto `main` after TVD-39 multi-select drag sync (#118) and blob get/put
(#116).

## Scope delivered

- Copy selected mid-chain nodes into an in-memory clipboard; only **local** edges
  (both ends in the selection) are kept
- Paste remaps node/edge ids, applies a visible offset (`PASTE_OFFSET` 48×48),
  clamps to layout bounds, and selects the clones
- Duplicate is copy+paste in one undoable `replace`
- Blocked illegal pastes / copies:
  - start/end cannot be copied
  - incomplete parallel fork/join scaffolds
  - proof-only kinds (`timer` / `subworkflow` / `update` / `blob_get` / `blob_put`)
    into a graph.v1 workflow
  - over the 50-node / 200-edge limits
- Wired in the sample workspace and connected Projects UI (Clipboard buttons +
  Ctrl/Cmd+C / V / D when not typing in a field)

Pure helpers: `web/src/canvas-clipboard.ts`. Coexists with TVD-39 drag sync:
`replace` keeps `selectedIds` when paste/duplicate supplies them; other replaces
still reset multi-select.

## Verification

- Local after rebase onto main (#118 + #116): `canvas-clipboard`, `model`,
  `canvas-align`, `App` (re-measure on tip)
- Does **not** claim system clipboard integration, WCAG/AT certification,
  production-provider acceptance, or auto-rewire of external edges after paste
