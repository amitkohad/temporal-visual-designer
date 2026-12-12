# Implementation: Hosted Dev Entra OID task assignees (F01-T005c2a)

Date: 2026-12-12. Nested slice of F01-T005c2 / NF-T002b Entra backlog.

## Delivered

- `LocalTaskAssignments` / `LocalTaskFields` accept optional additional Dev scopes
  keyed by configured Entra author object IDs; groups still fail closed.
- `apply_entra_task_participant_grants` idempotently grants Dev `task_participant`
  for those OIDs (revision-zero; revoked tombstones are not restored).
- Hosted Dev `open_backend` wires the allowlist and grants when Entra pilot env is
  set and tasks are enabled; local-demo synthetic user path unchanged when Entra
  is unset.
- ADR 0024 and operator docs updated for the Hosted Dev Entra OID assignee path.
- Recorded/mocked acceptance: local assignee/grant/field cases plus Entra-shaped
  bearer → inbox → decision critical path.

## Verification

```sh
uv run pytest nexusflow/tests/local/test_entra_task_assignees.py \
  nexusflow/tests/identity/test_entra_adapters.py \
  nexusflow/tests/local/test_task_profile.py \
  nexusflow/tests/local/test_task_fields.py
```

Result (2026-12-12): 50 passed. Ruff check/format and mypy on touched apps
passed. No live Microsoft tenant credentials were used. Tests use recorded JWKS
and synthetic tokens only.

## Explicit non-claims / remaining under F01-T005c2

- Live tenant consent, real JWKS fetch against a customer tenant, Graph
  overage/revocation with operator credentials (F01-T005c2b/c).
- Hosted Dev Graph/group assignees shipped separately as F01-T005c2d
  ([implementation-entra-group-assignees.md](implementation-entra-group-assignees.md)).
- Hosted Dev Temporal dual-placement shipped separately as F01-T005c2e
  ([implementation-entra-dual-placement.md](implementation-entra-dual-placement.md)).
- Environment switcher / grant feedback UI (F01-T003 / F01-T005d).
