# Implementation: Hosted Dev Entra Temporal dual-placement (F01-T005c2e)

Date: 2026-12-12. Nested slice of F01-T005c2 / TVD-60.

## Delivered

- Hosted Dev colocates Entra organization Dev onto the local-demo Temporal
  namespace/queue via `ColocatedDevPlacementRepository` (API placement overlay)
  and `colocated_dev_placement` (runtime acceptance). Persisted identity rows
  keep unique namespaces; overlay does not rewrite them.
- `TaskCreationActivities` and `LocalTaskWorkerAuthorization` accept additional
  Dev scopes so managed approval creation can target the Entra org when the
  workflow binding says so.
- Local runtime registers completion dispatchers for local-demo and colocated
  Entra scopes, and wires Entra assignee/group resolvers into the worker-side
  task service (same Hosted Dev allowlists as the API).
- Recorded/mocked acceptance for overlay, worker multi-scope, and open_backend
  colocated placement. No live Microsoft credentials required.

## Verification

```sh
uv run pytest nexusflow/tests/local/test_entra_dual_placement.py \
  nexusflow/tests/local/test_entra_task_assignees.py \
  nexusflow/tests/local/test_entra_group_assignees.py \
  nexusflow/tests/runtime/test_task_creation.py \
  nexusflow/tests/local/test_task_profile.py
```

Result (2026-12-12): 53 passed. Ruff check/format and mypy on touched modules
passed. No live Microsoft credentials were used.

## Explicit non-claims / remaining

- F01-T005c2b/c live JWKS/Graph (blocked without operator/dashboard secrets).
- Separate Temporal namespaces/queues per organization (production multi-tenant
  placement). Hosted Dev shares one local Temporal transport on purpose.
- Environment switcher / grant feedback UI (F01-T003 / F01-T005d).
