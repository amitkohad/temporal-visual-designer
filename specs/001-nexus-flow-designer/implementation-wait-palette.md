# Wait Activity palette (TVD-16)

Status: implemented and verified against **fake HTTP only** (Vitest + jsdom component
tests and Playwright Chromium with `page.route`). This is not evidence of a real
backend, real Temporal execution, Entra sign-in, or production providers.

## Contract choice (graph.v1 vs proof.v1)

ADR 0073 lists `wait` in `GRAPH_REJECTED_KINDS`. This increment **does not widen
graph.v1**. Wait stays on the existing **proof.v1** path:

| Layer | Kind / mapping |
| --- | --- |
| Designer visual | `timer` |
| Wire / proof | `wait` with `input_mapping.seconds` (0–86400, matches preflight) |
| Runtime | Existing Temporal timer / `waiting_timer` proof semantics |

Honest UX: the Activity palette disables Wait once Decision / parallel / join force
`graph.v1`, with copy that cites ADR 0073. Calendar “delay until” ships as a
separate palette entry ([implementation-delay-until-calendar.md](./implementation-delay-until-calendar.md));
only duration-in-seconds is configurable on Wait.

## What shipped

| Surface | Change |
| --- | --- |
| Activity palette entries | `web/src/activity-palette.ts` — Wait is a first-class searchable entry (`proofOnly`) |
| Connected Designer palette UX | `web/src/ActivityPalette.tsx` + Wait rail shortcut in `web/src/Projects.tsx` |
| Duration configure | `WaitDurationEditor` in `web/src/ProjectsGraphEditors.tsx`; `setWaitSeconds` / projection round-trip via `wait: { seconds }` on the visual node |
| Shortcut | Properties “Insert wait” remains; primary discovery is the Activity palette |

## Verification (fake HTTP)

From `web/`:

- `npx vitest run src/activity-palette.test.ts src/workflow-edit.test.ts src/project-projection.test.ts tests/ProjectsGraph.test.tsx`
- `npx playwright test e2e/graph-designer.spec.ts` (includes Wait insert/configure)

Covered acceptance:

- Wait appears in the Activity catalog, is findable by timer/sleep keywords, inserts a
  proof.v1 wait with configurable seconds, and saves `input_mapping.seconds`
  (`tests/ProjectsGraph.test.tsx`).
- Wait is disabled on the palette after Decision is present (graph.v1).
- Chromium fake-HTTP path configures duration from the palette
  (`e2e/graph-designer.spec.ts`).

## Not verified / remaining

- Calendar “delay until” authoring (shipped separately; see [implementation-delay-until-calendar.md](./implementation-delay-until-calendar.md)).
- `wait` as a first-class graph.v1 kind (explicitly deferred; would need ADR 0073 change).
- Real Temporal / launcher acceptance of palette-authored Wait (existing proof timer
  integration remains prior evidence; this PR claims Designer palette UX + fake HTTP).
- Variables / HTTP connector palette entries — out of scope. Retry and Child Workflow shipped separately ([implementation-retry-palette.md](./implementation-retry-palette.md), [implementation-child-workflow-palette.md](./implementation-child-workflow-palette.md)).
