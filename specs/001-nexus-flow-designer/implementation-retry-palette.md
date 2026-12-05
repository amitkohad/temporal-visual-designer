# Retry Activity palette (TVD-17)

Status: implemented and verified against **fake HTTP only** (Vitest + jsdom component
tests and Playwright Chromium with `page.route`), plus offline Python contract /
preflight unit coverage for policy → plan → proof `RetryPolicy` fields. This is not
evidence of a real Temporal browser acceptance path, Entra sign-in, or production
providers.

## Contract choice (attach vs wrapper)

**Choice: configure/attach pattern** — smaller change matching existing graph contracts.

| Approach | Why not / why yes |
| --- | --- |
| Wrapper node containing one child activity | New kind, layout, projection, and runtime nesting — larger than needed |
| **Attach `Node.policy` / `ExecutionPolicy` to a selected HTTP activity** | Wire already has `policy`; proof preflight already reads it; Designer only needed a palette + editor |

Retry is **not** a Temporal SDK `RegisterActivity` palette entry. Authors declare
attempts, backoff, and non-retryable error types on the selected HTTP step.

`graph.v1` still pins HTTP policy to the descriptor defaults (`timeout_seconds` 30,
`maximum_attempts` 1) per ADR 0073. Custom retry authoring is for **proof.v1** linear
workflows; under graph.v1 the editor is locked with honest ADR copy.

## What shipped

| Surface | Change |
| --- | --- |
| Contracts | `ExecutionPolicy` gains optional Temporal backoff fields with SDK-compatible defaults |
| Proof runtime | `Step` + preflight copy the fields; `ProofWorkflow` builds full `RetryPolicy` |
| Activity palette | `retry-palette.ts` + additive registration; configure-only card |
| Designer UX | `RetryPolicyEditor.tsx` on HTTP properties; rail shortcut |
| Spec evidence | this file; F03-T004e Retry subtask checked (fake HTTP) |

## Verification

From repo root / `web/`:

- `uv run pytest nexusflow/tests/runtime/test_preflight.py -q`
- `uv run pytest nexusflow/tests/designer_forms/test_graph_v1.py::test_http_policy_other_than_the_pinned_default_is_rejected -q`
- `npx vitest run src/activity-palette.test.ts src/retry-policy.test.ts tests/ProjectsGraph.test.tsx`
- `npx playwright test e2e/graph-designer.spec.ts`

Covered acceptance:

- Retry appears in the Activity catalog, is findable by backoff/attempts keywords, and
  requires a selected HTTP activity (`tests/ProjectsGraph.test.tsx`).
- Applying retry writes wire `policy` (attempts, backoff, non-retryable types) on save.
- graph.v1 locks the editor once Decision/parallel/join force the graph runtime.
- Proof preflight compiles extended policy fields onto `Step`.

## Not verified / remaining

- Child-workflow retry attach (optional later).
- Widening graph.v1 beyond the ADR 0073 descriptor pin.
- Real Temporal / launcher acceptance of palette-authored retry (proof unit path only
  for RetryPolicy construction; no browser Temporal claim).
- Wait / Child Workflow / Variables / HTTP connector palette entries remain separate
  TVD-14 items where not already shipped.
