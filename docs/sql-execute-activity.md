# SQL execute activity (parameterized writes / DDL-safe)

Mock-first Dev contract for `nexus.sql.execute@1.0.0` (ADR 0078). Live database
egress is not implemented. SQL query READ remains ADR 0076 /
`nexus.sql.query`.

Descriptor digest pin:
`sha256:6fdc0fb99c8fe605b87e8adb716775d70143f3a35bd5e7363ec12bb12a26b534`.

## Authoring

Business inputs: `connection_id`, `connection_revision`, `execution_mode`,
`fixture_digest` (mock), `statement`, `parameters`, optional `idempotency_key`,
`max_rows_affected`. Scope and operation ID are trusted host arguments.
Credentials and DSNs never appear in activity inputs or graph `input_mapping`.

Only single-statement write / DDL-safe text is accepted (`INSERT`, `UPDATE`,
`DELETE`, `MERGE`, `REPLACE`, `TRUNCATE`, `CREATE`, `ALTER`, `DROP`). READ
queries belong on SQL Query. Multi-statement SQL, `CALL`/`EXEC`, transaction
control, and privilege DDL are rejected before any provider call.

## Idempotency

Retries reuse the trusted `operation_id`. Prefer idempotent DDL (`IF NOT EXISTS`
/ `IF EXISTS`) and natural-key DML or an authored `idempotency_key`. Output
`status` reports `applied`, `already_applied`, `rejected`, or `ambiguous`.

## Outputs

Acceptance metadata only: `operation_id`, `execution_mode`, `status`,
`rows_affected`, optional `idempotency_key`. No result-set payloads.

## Connections and fixtures

Reuses opaque SQL connection metadata (`driver`, host, port, database,
`secret_reference`). Execute mock fixtures are a separate kind
(`sql-execute-mock-fixture-v1`) with digest pin on statement/parameters/status/
rows_affected (and optional idempotency key). They never fall back to a live
database.

## Designer

The Activity palette lists **SQL Execute** as `proofOnly: true`. Visual
`sql_execute` nodes serialize to wire `activity` with the pinned
`SQL_EXECUTE_ACTIVITY_REF` and forced `execution_mode: "mock"`. ADR 0073
`graph.v1` remains HTTP-mock-only.

## Verification

```sh
uv run pytest -q \
  nexusflow/tests/connectors/test_sql_execute_activity_types.py \
  nexusflow/tests/connectors/test_sql_execute_descriptor.py \
  nexusflow/tests/connectors/test_sql_execute_activity.py \
  nexusflow/tests/connectors/test_sql_execute_mocks.py \
  nexusflow/tests/connectors/test_builtin_catalog_mvp.py
cd web && npx vitest run src/activity-palette.test.ts \
  src/sql-execute-edit.test.ts src/project-projection.test.ts
```

## Remaining

- Live SQL dial / production secret vaults
- Temporal proof dispatch registration for `nexus.sql.execute`
- graph.v1 widen
- Full F08-A01–A05 browser/production acceptance
