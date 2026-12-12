# Figma handoff and review register

File: [Nexus Flow Designer — Product Experience](https://www.figma.com/design/6WxO7fCgLm0yq9UUv0o4wv).

Status: reference-led Designer canvas visual direction approved by the user on 2026-10-23. Live Figma MCP inventory (2026-12-12) records page frames, canvas region node IDs, library subscriptions and static-state gaps (NF-T018c / NF-T019c / NF-T020b). Shared product-component freeze, clickable prototypes, accessibility certification and usability verification remain pending. Figma MCP authentication verified on 2026-10-23; re-verified 2026-12-12. Requirements and review gates: [ux-design.md](ux-design.md).

## Artifact tracking

| Artifact | Reference | State |
|---|---|---|
| Product concept file | File link above; single page `0:1` · **01 · Experience concepts** | Created |
| Shared components/tokens | No local Figma `COMPONENT` nodes in file; SDS Button instances only on older frames; code tokens in [`web/src/tokens.css`](../../web/src/tokens.css) revision **2026-12-12**; catalogs NF-T018b / NF-T018c | Partial — inventory recorded; product Figma library freeze still open |
| Designer UX-S02 | [Spatial frame 5:14](https://www.figma.com/design/6WxO7fCgLm0yq9UUv0o4wv?node-id=5-14) | Visual direction approved 2026-10-23; region IDs inventoried (NF-T018c/020b); initial frame 2:132 superseded |
| Mobile task UX-S05 | [Frame 2:193](https://www.figma.com/design/6WxO7fCgLm0yq9UUv0o4wv?node-id=2-193) | Static happy-path concept; state variants pending |
| Admin activation UX-S07 | [Frame 2:218](https://www.figma.com/design/6WxO7fCgLm0yq9UUv0o4wv?node-id=2-218) | Static happy-path concept; other Admin/connection states pending |
| Clickable journeys | No prototype comments or journey entry points found (MCP `get_comments` empty 2026-12-12) | Pending |
| Accessibility review | Contrast/focus/keyboard annotations and findings | Smoke (NF-T017b) + Chromium contrast (NF-T017c); certification pending — static frames do not certify |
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

## Live Figma design-system inventory (NF-T018c)

Figma MCP session against file `6WxO7fCgLm0yq9UUv0o4wv` on **2026-12-12**. Advances UX-T001 inventory only. Does **not** freeze a product component library, assign durable local component IDs, or close parent NF-T018 / UX-T001.

| Finding | Evidence | Implication |
|---|---|---|
| Page set | One page: `0:1` · 01 · Experience concepts | No separate foundations/components page yet |
| Top-level frames | `2:132` UX-S02 stacked (superseded); `2:193` UX-S05 mobile task; `2:218` UX-S07 activation; `5:14` UX-S02 v2 spatial (approved) | UX-S01/S03/S04/S06/S08 still lack dedicated frames |
| Local components | Metadata: **0** `COMPONENT` / component-set nodes in file | Product design system not authored as editable main components |
| Library instances | **4** SDS `Button` instances: `2:140`, `2:144` (frame 2:132), `2:212` (2:193), `2:237` (2:218). Frame **5:14 has none** | Spatial canvas is freeform frames/text/vectors, not SDS instances |
| Subscribed libraries | Simple Design System; Material 3 Design Kit; Apple UI kits (iOS/macOS/watchOS/visionOS) | SDS is the only library with product instances in-file; Apple kits unused for these frames |
| SDS references usable for later freeze | Button set key `cc8b558dc7d9684011b6b99ce8e6509399bc836b`; Background/Default/Default variable key `a4865545b526a5b3399a512667f40c9efe0c2fc4` (SDS Color collection) | External library keys — not product-owned token revision |
| Variables on approved canvas | `get_variable_defs` for `5:14` and toolbar control `5:32` returned **empty** | No bound semantic variables on the approved spatial frame |
| File comments | `get_comments` → empty | No review threads or prototype notes in file |

Ownership rule (unchanged): one design-system owner may create a future foundations page / local components; screen owners keep dedicated frames and must not edit shared mains concurrently.

## Approved canvas region register (NF-T020b; still provisional)

Exact region node IDs from live metadata of approved frame [5:14](https://www.figma.com/design/6WxO7fCgLm0yq9UUv0o4wv?node-id=5-14) (1600×1000). Extends NF-T020a with Figma IDs. **Not** a user-reviewed UX-T006 freeze; parents NF-T020 / UX-T006 remain open.

| Region | Node ID | Notes |
|---|---|---|
| Application header | `5:15` | Brand, org/project, DEV chip `5:19`, search, avatar |
| Workflow toolbar | `5:24` | Title, draft identity, saved status, undo/redo `5:30`, Validate `5:32`, Test `5:34`, Export `5:36` |
| Spatial canvas | `5:38` | Dot grid + graph |
| Start / End events | `5:1745` / `5:1786` | Circular start; end event |
| Human task node | `5:1749` | Manager approval |
| Decision (selected) | `5:1757`–`5:1758` | Halo + diamond; Approved `5:1762` / Rejected `5:1764` branch chips |
| Activity nodes | `5:1766`, `5:1771`, `5:1778` | Create reference; Set data; Call subworkflow |
| Directed connections | `5:1731`+ / `6:14`+ | Curved connectors with label-clearance variants |
| Activity tools rail | `5:1675` | Collapsed activity icons |
| Execution tools rail | `5:1695` | Collapsed execution controls |
| Decision properties | `5:1704` | Setup / Inputs / Outputs chrome; condition; outgoing paths |
| Zoom / minimap | `5:1789` / `5:1791` | Fit/zoom + minimap |
| Editor status | `5:1799` | Outline · Keyboard shortcuts · Help; draft/env |

Screenshot MCP review (2026-12-12): readable hierarchy, both Approved/Rejected branches, selected decision + inspector. Layout review only — not measured contrast, focus, keyboard, AT or usability certification.

## Figma interaction / state coverage from static frames (NF-T019c)

Static-frame coverage for UX-T002–004 inventory. Distinguishes illustrated chrome from missing states and from tested prototypes. Does **not** claim UX-A01–07 usability, clickable prototypes, AT sessions or parent NF-T019 closure.

| Screen / concern | Illustrated in Figma today | Missing / not annotated | Static vs tested |
|---|---|---|---|
| UX-S02 happy authoring | Header, toolbar, rails, graph with both branches + convergence, selected decision, properties Setup, zoom/minimap, status | Focus/hover/disabled/error/loading for controls; empty canvas; validation failure chrome; save conflict; offline; unauthorized; collapsed inspector; connection-handle/snapping prototypes; Inputs/Outputs tab contents | Static concept; React covers partial interactions (see NF-T019a/b) — not prototype-tested |
| UX-S02 keyboard / a11y | Status text mentions Outline · Keyboard shortcuts · Help | Focus rings, skip-link annotation, port target-size, non-color state matrix | Annotations incomplete; code smoke only |
| UX-S05 mobile task (`2:193`) | Inbox→detail happy path, amount, progress, comment, Approve SDS button, Reject/Delegate text | Attachment error, delegation flow, unauthorized, loading, validation failure | Static only |
| UX-S07 activation (`2:218`) | Import→validate→bind→review copy, optional CR/evidence, Activate SDS button | Permission-denied, binding failure, rollback confirm, loading | Static only |
| UX-S01 / S03 / S04 / S06 / S08 | No dedicated frames | All required states | Block UX-T002–004 completion |
| Clickable journeys (UX-T005) | None found | Prototype flows for UX-A01–07 | Open |
| UX-A08 spatial path | Start → approval → decision → Approved/Rejected → end readable on `5:14` | Interactive portability under reflow; non-color branch proof under AT | Static illustration only |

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
| UX-A07 shared component freeze | Pending | CSS semantic tokens shared across screens | No local Figma component IDs; SDS Button keys only on older frames (NF-T018c) |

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
| Canvas region node IDs | NF-T020b table above (live MCP 2026-12-12) | Inventoried; not user-frozen |
| Code token revision | `web/src/tokens.css` 2026-12-12 (`#007a86` accent/teal) | Code-owned; no variables bound on frame 5:14 |
| Code component catalog | NF-T018b table above | Code-owned |
| Figma library inventory | NF-T018c (SDS + empty local components) | Inventory only |
| Screen owners | UX-S01–08 table (NF-T018a) | Owners assigned; Figma frames incomplete |
| Unresolved limitations | No local Figma components; missing state frames for S01/S03/S04/S06/S08 and variants on S02/S05/S07; no clickable journeys; canvas port target-size neighbor overlap; no AT/usability review | Blocks NF-T020 closure |

## Initial review evidence and limitations

Created through Figma MCP as editable text/auto-layout layers with Simple Design System button instances (on frames 2:132 / 2:193 / 2:218) and, historically, imported spacing/background variables. Frame **5:14** is freeform spatial chrome without SDS instances or bound variables (re-checked 2026-12-12). DM Sans remains the proposed product typeface; neutral surfaces and teal accents are a draft direction. Screenshots of the concept frames were inspected for readable labels, separation and hierarchy. This is a layout review, not measured contrast or accessibility certification.

Approved spatial frame 5:14 illustrates both Approved and Rejected branches with convergence, undo/validate/test chrome and a selected-decision inspector. Interactive connection handles, focus/hover/disabled/error/loading variants, keyboard annotations, complete state sets and clickable prototypes remain pending. Task/Admin concepts show the primary happy path; error, loading, authorization and responsive variants must be designed before handoff. No user testing or product-owned component library freeze has been completed.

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
