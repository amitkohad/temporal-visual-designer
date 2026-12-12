# Implementation: Hosted Dev Entra group assignees (F01-T005c2d)

Date: 2026-12-12. Nested slice of F01-T005c2 / TVD-55.

## Delivered

- `NEXUSFLOW_ENTRA_ASSIGNEE_GROUP_IDS` / `assignee_group_ids` config for allowlisted
  Entra group object IDs.
- `LocalTaskAssignments` expands allowlisted groups among configured author OIDs
  through an injected `GroupResolver` (fail closed without Graph / on directory
  errors / unknown groups).
- Hosted Dev wires group expansion only when Graph credentials compose a resolver;
  bootstraps group `task_participant` grants (revision-zero, no tombstone restore).
- Recorded/mocked acceptance for expansion, grants, and Graph-gated wiring.

## Verification

```sh
uv run pytest nexusflow/tests/local/test_entra_group_assignees.py \
  nexusflow/tests/local/test_entra_task_assignees.py \
  nexusflow/tests/identity/test_entra_adapters.py \
  nexusflow/tests/local/test_task_profile.py
```

Result (2026-12-12): 53 passed. Ruff check/format and mypy on touched apps
passed. No live Microsoft Graph credentials were used.

## Explicit non-claims / remaining under F01-T005c2

- F01-T005c2b Live tenant consent / real JWKS fetch (blocked without operator /
  dashboard secrets).
- F01-T005c2c Live Graph overage paging / revocation smoke (same secret blocker).
- F01-T005c2e Hosted Dev Temporal dual-placement shipped separately
  ([implementation-entra-dual-placement.md](implementation-entra-dual-placement.md)).
- Full directory group→member listing beyond the Hosted Dev author OID candidate pool.
