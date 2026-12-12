# Decision Activity palette (TVD-15)

Status: implemented and verified against **fake HTTP only** (Vitest + jsdom component
tests and Playwright Chromium with `page.route`). This is not evidence of a real
backend, real Temporal execution, Entra sign-in, or production providers.

Contract source: ADR 0073 (`graph.v1` closed rule subset + mandatory `default_port`);
shared models in `web/src/graph-contract.ts` / `nexusflow/contracts/graph.py`. Reuses the
existing `insertGraphDecision` / `DecisionRulesEditor` authoring path.

## What shipped

| Surface | Change |
| --- | --- |
| Activity palette entries | `web/src/activity-palette.ts` — Decision is a first-class searchable palette entry (not a Temporal Activity descriptor; graph.v1 control node) |
| Connected Designer palette UX | `web/src/ActivityPalette.tsx` + rail/panel in `web/src/Projects.tsx` — insert Decision from Activities search; configure via existing Decision rules editor |
| Layout | `web/src/projects.css` — activity rail column on the connected workspace |
| Shortcut | Properties "Insert Decision" remains for keyboard insertion; primary discovery is the Activity palette |

`proof.v1` stays the runtime when the workflow has no `decision` / `parallel` / `join`
node (`runtimeVersionForWorkflow` / ADR 0073 section 2). Inserting Decision switches the
activation path to `graph.v1` through the existing release controls.

## Verification (fake HTTP)

From `web/`:

- `npx vitest run src/activity-palette.test.ts tests/ProjectsGraph.test.tsx`
- `npx playwright test e2e/graph-designer.spec.ts` (Decision insert via Activity catalog)

Covered acceptance:

- Decision appears in the Activity catalog, is findable by search keywords, inserts a
  rule decision with a mandatory default port, and opens the Decision rules editor
  (`tests/ProjectsGraph.test.tsx` "inserts and configures Decision from the Activity palette").
- Chromium author → validate → publish → activate `graph.v1` → start → progress path uses
  the Activity palette for Decision (`e2e/graph-designer.spec.ts`).
- Live launcher path (`e2e-live/mvp-slice.spec.ts`) also inserts Decision from the palette;
  that file still requires a real local Temporal launcher and is not claimed here.

## Not verified / remaining

- Catalog-backed `/activities` listing of Temporal Activity descriptors (HTTP/email/notify)
  — separate TVD-14 items; Decision is authoring-palette only.
- Variables palette entries — out of this PR's scope. Wait, Retry, and Child Workflow shipped separately ([implementation-wait-palette.md](./implementation-wait-palette.md), [implementation-retry-palette.md](./implementation-retry-palette.md), [implementation-child-workflow-palette.md](./implementation-child-workflow-palette.md)).
- Real-validator located errors for missing default / unpaired join closed under F03-T004e via
  [implementation-react-graph-designer.md](./implementation-react-graph-designer.md) (TVD-47 live suite).
