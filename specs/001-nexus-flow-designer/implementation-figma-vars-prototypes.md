# Figma variable bind + prototypes (NF-T018e / NF-T019e)

Branch: `feature/figma-vars-prototypes-564e`. Continues
[implementation-figma-states-local-components.md](implementation-figma-states-local-components.md).
Does **not** claim WCAG/AT certification, representative-user usability, or
owner UX-T006 / parent NF-T018–020 freeze.

## Bounded scope

1. **NF-T018e** — Bind `NF / Semantic` variables onto approved canvas `5:14`
   chrome; verify with `get_variable_defs`
2. **NF-T019e** — Deepen state matrices (offline, debugger disconnected, form 390)
   and author UX-T005 journey hub with Interactivity API clickable navigations
3. Spec updates: [design-handoff.md](design-handoff.md), [ux-design.md](ux-design.md),
   [tasks.md](tasks.md)

## Evidence highlights (2026-12-12)

| Item | ID / result |
|---|---|
| Bound vars on `5:14` | `ink`, `muted`, `teal`, `surface`, `white`, `success` |
| Offline / disconnected / form 390 | `19:56`, `19:76`, `19:96` |
| Journey hub (flow start) | `19:112` |
| Sample path | empty projects → empty canvas → validation |
| Page flow starts | Journey hub; Authoring from empty; Mobile task error |

## Explicitly not claimed

- Owner-accepted UX-T001 / UX-T006 freeze
- Five-user usability acceptance of UX-A01–07
- WCAG 2.2 AA or assistive-technology certification
- Closure of parents **NF-T018**, **NF-T019**, or **NF-T020**

Nested **NF-T018e** and **NF-T019e** are checked for this increment only.
