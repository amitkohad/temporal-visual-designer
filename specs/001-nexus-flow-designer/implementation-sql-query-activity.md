# SQL query Activity palette (TVD-23)

Status: implemented and verified against **fake ports / in-memory SQL mocks /
Vitest + jsdom**. This is **not** live database egress, SQL execute/writes,
graph.v1 widen, Temporal proof-worker registration, or browser F08-A01–A05
acceptance.

## Contract choice

[ADR 0076](../../docs/decisions/0076-sql-query-activity.md) freezes
`nexus.sql.query@1.0.0` for parameterized READ queries with:

- Opaque SQL connection metadata (`driver`, host, port, database,
  `secret_reference`) — no credentials in graph `input_mapping`
- Statement + named/positional parameters + `max_rows` / `max_cell_chars`
- Mock fixtures with digest pin and exact statement/parameter match
- Summary-only output (`operation_id`, `execution_mode`, `row_count`, `columns`)
- Designer palette entry marked `proofOnly: true` (ADR 0073 stays HTTP-only)

Digest pin:

`sha256:07837ef0c11695e1fc3e3f50f243257d134ed141fc19fb64fef9c6d038dee34e`

## What shipped

| Surface | Change |
| --- | --- |
| ADR / guide | `docs/decisions/0076-sql-query-activity.md`, `docs/sql-query-activity.md` |
| Activity contracts | `sql_activity_types.py`, `sql_descriptor.py`, `sql_activity.py` |
| Connections | `sql_connection_*.py` + signed `/sql-connections/...` routes |
| Mock fixtures | In-memory store/admin/executor + `/sql-connections/.../mock-fixture` |
| Builtin catalog | Dev `_FACTORIES` includes SQL beside HTTP |
| Designer | Palette `sql`, `SqlStepEditor`, wire/projection helpers |

## Verification

```sh
uv run pytest -q \
  nexusflow/tests/connectors/test_sql_activity_types.py \
  nexusflow/tests/connectors/test_sql_descriptor.py \
  nexusflow/tests/connectors/test_sql_activity.py \
  nexusflow/tests/connectors/test_sql_connection_types.py \
  nexusflow/tests/connectors/test_sql_mocks.py \
  nexusflow/tests/connectors/test_builtin_catalog_mvp.py
cd web && npx vitest run src/activity-palette.test.ts \
  src/workflow-edit-graph.test.ts src/project-projection.test.ts
```

Recorded locally this turn: **39** pytest cases green; **55** Vitest cases green
on the suites above. MVP slice / graph profile suites still green after builtin
catalog expansion.

## Not verified / remaining

- Live SQL driver dial / DNS / TLS / production secret vaults
- SQL execute (writes) — separate task
- Temporal `proof_dispatch` / worker registration for `nexus.sql.query`
- graph.v1 activity widen (intentionally not done)
- Connections browser form for SQL (API + Designer picker paths exist; full
  Connections UI form deferred)
- Full F08-A01–A05 browser/production acceptance
