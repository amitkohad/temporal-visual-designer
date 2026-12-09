# SQL execute Activity palette (TVD-24)

Status: implemented and verified against **fake ports / in-memory SQL execute
mocks / Vitest + jsdom**. This is **not** live database egress, Temporal
proof-worker registration, graph.v1 widen, or browser F08-A01–A05 acceptance.

## Contract choice

[ADR 0078](../../docs/decisions/0078-sql-execute-activity.md) freezes
`nexus.sql.execute@1.0.0` for parameterized writes / DDL-safe execute with:

- Opaque SQL connection metadata reuse (`sql` connector type from ADR 0076)
- Statement + named/positional parameters + optional `idempotency_key` +
  `max_rows_affected`
- Acceptance metadata outputs (`status`, `rows_affected`) — no result sets
- Separate execute mock fixtures (`sql-execute-mock-fixture-v1`) with digest pin
- Designer palette entry marked `proofOnly: true` (ADR 0073 graph.v1 stays
  HTTP-only)
- No credentials in graph `input_mapping`

Digest pin:

`sha256:6fdc0fb99c8fe605b87e8adb716775d70143f3a35bd5e7363ec12bb12a26b534`

## What shipped

| Surface | Change |
| --- | --- |
| ADR / guide | `docs/decisions/0078-sql-execute-activity.md`, `docs/sql-execute-activity.md` |
| Activity contracts | `sql_execute_activity_types.py`, `sql_execute_descriptor.py`, `sql_execute_activity.py` |
| Mock fixtures | In-memory execute store/admin/executor + `/sql-connections/.../execute-mock-fixture` |
| Builtin catalog | Dev `_FACTORIES` includes SQL execute beside query/blob/HTTP |
| Designer | Palette `sql_execute`, `SqlExecuteStepEditor`, `sql-execute-edit.ts` |

## Verification

```sh
uv run pytest -q \
  nexusflow/tests/connectors/test_sql_execute_activity_types.py \
  nexusflow/tests/connectors/test_sql_execute_descriptor.py \
  nexusflow/tests/connectors/test_sql_execute_activity.py \
  nexusflow/tests/connectors/test_sql_execute_mocks.py \
  nexusflow/tests/connectors/test_builtin_catalog_mvp.py
cd web && npx vitest run src/activity-palette.test.ts \
  src/sql-execute-edit.test.ts src/project-projection.test.ts \
  src/workflow-edit-graph.test.ts
```

Recorded locally this turn: **36** pytest cases green; **60** Vitest cases green
on the suites above.

## Not verified / remaining

- Live SQL driver dial / DNS / TLS / production secret vaults
- Temporal `proof_dispatch` / worker registration for `nexus.sql.execute`
- graph.v1 activity widen (intentionally not done)
- Connections browser form for SQL execute fixtures (API + Designer picker paths exist)
- Full F08-A01–A05 browser/production acceptance
- JSON / calendar connectors (untouched; intentionally disjoint)
