# Figma handoff and review register

File: [Nexus Flow Designer — Product Experience](https://www.figma.com/design/6WxO7fCgLm0yq9UUv0o4wv).

Status: reference-led Designer canvas visual direction approved by the user on 2026-10-23. Interactive states, shared design-system freeze, accessibility and usability verification remain pending. Figma MCP authentication and file creation verified on 2026-10-23. Requirements and review gates: [ux-design.md](ux-design.md).

## Artifact tracking

| Artifact | Reference | State |
|---|---|---|
| Product concept file | File link above | Created |
| Shared components/tokens | Figma library node IDs still pending; code tokens in [`web/src/tokens.css`](../../web/src/tokens.css) revision **2026-12-12** (`--teal`/`--accent` `#007a86`, AA text on white/surface); code component catalog below (NF-T018b) | Partial — code-side ownership + catalog recorded; Figma freeze still open |
| Designer UX-S02 | [Spatial frame 5:14](https://www.figma.com/design/6WxO7fCgLm0yq9UUv0o4wv?node-id=5-14) | Visual direction approved 2026-10-23; initial frame 2:132 superseded |
| Mobile task UX-S05 | [Frame 2:193](https://www.figma.com/design/6WxO7fCgLm0yq9UUv0o4wv?node-id=2-193) | Static concept reviewed; debugger/task states pending |
| Admin activation UX-S07 | [Frame 2:218](https://www.figma.com/design/6WxO7fCgLm0yq9UUv0o4wv?node-id=2-218) | Static concept reviewed; other Admin/connection states pending |
| Clickable journeys | Record prototype entry points | Pending |
| Accessibility review | Contrast/focus/keyboard annotations and findings | Smoke (NF-T017b) + Chromium contrast (NF-T017c); certification pending |
| Business-user usability review | Session outcomes against UX-A01–07 | Pending |
| User-approved canvas direction | Frame 5:14, visual revision v2, 1600×1000 | Approved 2026-10-23; other screens and interaction validation pending |

Every approved screen needs frame URL/node ID, component/token version, interaction/state annotations, feature/acceptance IDs, screenshot review outcome, owner and open defects. Do not claim interaction, responsiveness or accessibility merely from a static screenshot. Figma permission to edit design does not imply approval to implement it.

## Screen-state inventory and ownership (NF-T018a)

Code-side inventory of UX-001–012 screen owners and known states. This does **not** freeze the Figma shared library or close parent NF-T018.

| Screen | Feature owner | Figma | Shipped React surface | Documented states covered in product UI today | Still missing for design freeze |
|---|---|---|---|---|---|
| UX-S01 Projects/templates/history/conflict | 02 + 03 | No dedicated frame yet | `Projects.tsx` | Connect, list, template create, open, save conflict banner, validation issues | Empty/offline/unauthorized variants as annotated Figma states |
| UX-S02 Designer canvas | 03 | Frame 5:14 approved visual | `App.tsx` sample + connected `Projects` canvas | Selection, insert, outline, properties, skip link, keyboard help, minimap/zoom | Full interaction annotations, all empty/error/loading chrome in Figma |
| UX-S03 Form builder + preview | 03 | Pending | `FormBuilder.tsx`, `FormRenderer.tsx` | Connect, list, edit, validation (`aria-invalid`) | Desktop/mobile preview frames; conditional-field states |
| UX-S04 Debugger | 07 | Pending (beyond happy path) | `DebuggerPanel.tsx` | Connect, session list, step/continue, overlay | Paused/running/waiting/error/reconnect frame set |
| UX-S05 Task inbox/detail | 06 | Frame 2:193 static | `Tasks.tsx` | Connect, inbox, detail, approve/reject, form | Delegation/attachment error/mobile 390 complete state set |
| UX-S06 Admin catalog | 04 | Pending | `AdminCatalog.tsx` | Connect, list, deprecate/publish actions | Import → validation full journey frames |
| UX-S07 Admin promote/activate | 09 | Frame 2:218 static | `Promote.tsx`, `ProdSupport.tsx`, `ReleaseControls.tsx` | Stage/materialize/activate/rollback controls in Dev | Optional Prod evidence + denied-permission frames |
| UX-S08 Connections | 08 | Pending | `Connections.tsx` | HTTP/email connection setup forms | Denied/unavailable/secret-redaction annotated states |

Shared-frame collision rule (unchanged): one design-system owner edits shared Figma foundations; screen owners use dedicated frames. Code token owner for this increment: React web lane (`web/src/tokens.css`, `web/src/app.css`).

## Code design-system component catalog (NF-T018b)

Code-side shared building blocks used across screens. This is **not** a Figma component-ID freeze and does **not** close parent NF-T018 / UX-T001.

| Component / pattern | Code reference | Default / focus / disabled / error / loading notes |
|---|---|---|
| Semantic tokens | `web/src/tokens.css` | `--ink`, `--muted`, `--teal`, `--accent`, `--surface`, `--border`, `--success`, `--danger`, `--focus`; `:focus-visible` ring; `prefers-reduced-motion` |
| Primary / default buttons | `tokens.css` + per-surface CSS | Min height 36px; disabled opacity; hover on non-disabled |
| Text inputs / textareas | `tokens.css` | Shared border/radius; invalid via `aria-invalid` in forms |
| Dev-loop / sample nav | `app.css` `.dev-loop-nav`, `.sample-nav` | `aria-current="page"` on active |
| Skip link | `app.css` `.skip-link` | Off-screen until focus; Sample workspace only today |
| Activity / execution rails | `app.css` / Projects styles | Labeled `aside` regions; icon buttons with `aria-label` |
| Canvas nodes / ports / edges | `canvas.css`, `Canvas.tsx`, `CanvasConnectLayer.tsx` | Node buttons `aria-pressed`; ports ≥24×24 hit area (visual disc smaller); keyboard help `canvas-sr-only` |
| Outline / properties panels | Sample + Projects | `nav` / `aside` landmarks; close controls labeled |
| Status / alert live regions | Tasks, Projects, Forms, … | `role="status"` / `role="alert"` / `aria-live="polite"` |
| Status badges / env chip | `.environment`, task/list current markers | Text + color; not color-only |

Owner for concurrent code edits to shared tokens/components: single React web lane (same rule as Figma shared foundations).

## Static Figma vs shipped interaction coverage (NF-T019a)

Distinguishes static concepts from implemented UI. Does **not** claim UX-A01–07 usability review, clickable Figma prototypes, or NF-T019/NF-T020 closure.

| Acceptance | Static Figma | Shipped / tested in code | Gap |
|---|---|---|---|
| UX-A01 template → approval language | Partial concepts | Purchase/onboarding starters + approval insert | No representative-user study |
| UX-A02 mapping/conflict recovery | Not designed | Save conflict + validation issue list in Projects | No annotated recovery prototype |
| UX-A03 keyboard-only authoring | Annotations pending | Skip link, outline select without drag ([keyboard-authoring-path.test.tsx](../../web/tests/keyboard-authoring-path.test.tsx) NF-T019b); insert controls; canvas keyboard help; axe smoke | No full AT verification |
| UX-A04 Dev debugger clarity | Pending | Debugger Dev session controls + banners | State matrix incomplete in Figma |
| UX-A05 Prod activation without evidence | Frame 2:218 happy path | Prod support / promote surfaces exist | Permission-denied teaching states incomplete |
| UX-A06 390px task/form | Frame 2:193 concept | Tasks/forms usable at narrow widths in implementation; not certified | No 390 prototype review |
| UX-A07 shared component freeze | Pending | CSS semantic tokens shared across screens | No Figma component ID freeze |

## Accessibility smoke findings (NF-T017b/c; not certification)

| Finding | Severity | Disposition |
|---|---|---|
| `--accent` `#009cab` text on white ≈ 3.31:1 (below AA normal text) | Serious (contrast) | Fixed: `--accent`/`--teal` → `#007a86` (≥4.5:1 on white and `--surface`) with token unit proof |
| Sample / Tasks / Forms / Debugger / Connections / Admin / Promote / Prod connect shells | — | axe-core jsdom smoke (color-contrast disabled in jsdom) reports no serious violations |
| Sample workspace Chromium axe (color-contrast enabled) | — | Passes serious A/AA tags with `target-size` disabled; see NF-T017c |
| Canvas ports / edge endpoints target-size vs dense node edges | Serious (WCAG 2.2 target-size) | Hit areas expanded to 24×24; residual neighbor/obscured overlap remains open for certification |
| Full WCAG 2.2 AA, AT, and five-user usability | Critical gate | Still open — see measured-results and parent NF-T017 / NF-T019 |

## Provisional code handoff register (NF-T020a; not user freeze)

Exact references implementers may use **today** under the existing 2026-11-09 bounded UI authorization. This does **not** close parent NF-T020 / UX-T006 and is **not** a user-reviewed Figma freeze.

| Reference | Value | Review state |
|---|---|---|
| Approved canvas visual direction | Figma frame [5:14](https://www.figma.com/design/6WxO7fCgLm0yq9UUv0o4wv?node-id=5-14), 2026-10-23 | User-approved visual only |
| Code token revision | `web/src/tokens.css` 2026-12-12 (`#007a86` accent/teal) | Code-owned; Figma tokens pending |
| Code component catalog | NF-T018b table above | Code-owned |
| Screen owners | UX-S01–08 table (NF-T018a) | Owners assigned; Figma frames incomplete |
| Unresolved limitations | Missing Figma state frames; no clickable journeys; canvas port target-size neighbor overlap; no AT/usability review; Admin/mobile/form complete state sets | Blocks NF-T020 closure |

## Initial review evidence and limitations

Created through Figma MCP as editable text/auto-layout layers with Simple Design System button instances and imported spacing/background variables. DM Sans is the proposed product typeface; neutral surfaces and teal accents are a draft direction. Screenshots of all three frames were inspected for readable labels, separation and hierarchy. This is a layout review, not measured contrast or accessibility certification.

The canvas concept shows the approval path only; the alternate decision path, explicit connections, keyboard/undo controls, complete state variants and full prototype remain pending. Task/Admin concepts show the primary happy path; error, loading, authorization and responsive variants must be designed before handoff. No user testing, complete component library, interactive behavior or implementation has been completed.

## Reference-led revision

The user requested a spatial workflow designer based on their supplied reference. Frame 5:14 replaces the stacked-card authoring direction with compact activity nodes, circular events, diamond decision, Approved/Rejected branches, curved convergence, slim rails, zoom/minimap and contextual inspector. The editable 1600×1000 frame was visually reviewed, and connector strokes were adjusted to clear labels. The user approved this visual direction on 2026-10-23. Static control states remain illustrative; interactive implementation and usability validation are pending. The earlier note about the missing alternate branch applies only to superseded frame 2:132. Production icons still require a consistent accessible vector set.

## Approval scope and change control

2026-11-10 connected workspace increment adds project discovery and revision-aware
presentation saving using the existing canvas, semantic tokens and labeled forms.
Independent browser screenshots cover the bounded connected screens at 1280/800
pixels. This is implementation evidence, not a new approved Figma prototype or
full usability/accessibility certification. See [increment 068](implementation-react-projects.md).

2026-11-09 implementation authorization: the user explicitly requested starting
React business-user tasks. A bounded local workspace now implements the approved
5:14 spatial direction under [increment 067](implementation-react-designer.md),
using retrieved child-node design context and intact exported SVG assets. Shared
semantic CSS tokens and tested sample interactions provide an initial code
handoff, not completion of the full Figma library/prototype/usability review.
NF-T018–020 remain open; this explicit user authorization permits the bounded
implementation without repeating canvas-direction approval. Remaining forms,
Admin/task screens, live integration and full accessibility readiness remain open.

Approval evidence: the user confirmed the revised UI looks good and requested specification updates on 2026-10-23. The approved canvas direction includes compact labeled icon nodes, circular events, diamond decisions, dotted workspace, directional curved/orthogonal connectors, labeled alternative branches, slim activity/execution rails, contextual properties, zoom and minimap. Preserve these in subsequent designs and implementation. Frame IDs identify editable artifacts, not immutable Figma versions; this dated v2 record identifies the reviewed visual direction. Later revisions must be recorded explicitly.

This approval covers the Designer canvas concept only. It does not approve every Admin/mobile/form screen, claim accessibility or usability tests passed, close NF-T018–020, or authorize application implementation. Complete interaction annotations, consistent vector icons, state coverage and component/token handoff before marking UI readiness complete. No need to request this same canvas-direction approval again unless materially changing it.
