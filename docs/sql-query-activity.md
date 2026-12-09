# SQL query activity (parameterized reads)

Mock-first Dev contract for `nexus.sql.query@1.0.0` (ADR 0076). Live database
egress and SQL execute/writes are not implemented.

## Authoring

Business inputs: `connection_id`, `connection_revision`, `execution_mode`,
`fixture_digest` (mock), `statement`, `parameters`, `max_rows`, `max_cell_chars`.
Scope and operation ID are trusted host arguments. Credentials and DSNs never
appear in activity inputs or graph `input_mapping`.

Only single-statement `SELECT` / `WITH`…`SELECT` text is accepted. Writes, DDL,
and multi-statement SQL are rejected before any provider call.

## Outputs

Summary only: `operation_id`, `execution_mode`, `row_count`, `columns` (names).
Raw row payloads are omitted from activity results.

## Connections and fixtures

SQL connections store `driver`, host, port, database, and optional opaque
`secret_reference`. Public metadata exposes digests and `has_secret_reference`,
never host/database/secret values. Dev mock fixtures pin statement + parameters
to a digest and never fall back to a live database.

## Designer

The Activity palette lists **SQL Query** as `proofOnly: true`. Visual `sql`
nodes serialize to wire `activity` with the pinned `SQL_QUERY_ACTIVITY_REF` and
forced `execution_mode: "mock"`. ADR 0073 `graph.v1` remains HTTP-mock-only.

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

## Remaining

- Live SQL dial / production secret vaults
- SQL execute (writes) as a separate activity
- graph.v1 widen and Temporal proof dispatch registration beyond authoring/mocks
- Full F08-A01–A05 browser/production acceptance
