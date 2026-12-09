# ADR 0078: SQL execute activity (parameterized writes / DDL-safe)

Status: accepted for mock-first Dev contracts, acceptance metadata outputs,
idempotency guidance, fixtures, and Designer palette configuration. Live database
egress remains open (separate task). SQL query READ stays ADR 0076.

## Decision

Add `nexus.sql.execute@1.0.0` as a content-addressed activity contract for
**parameterized write and DDL-safe execute statements**. Capability id
`connector.sql.execute.v1`. Connector type `sql` (reuse opaque SQL connection
metadata from ADR 0076). This increment freezes authoring/input/output identity,
mock fixture digests, idempotency guidance, and Designer configuration without
embedding credentials in the graph.

Business inputs contain `connection_id`, `connection_revision`, `execution_mode`,
mock `fixture_digest`, `statement`, `parameters`, optional `idempotency_key`, and
`max_rows_affected`. Scope and operation ID are trusted host arguments and are
forbidden as business fields. Credentials, DSNs with passwords, driver options,
and arbitrary connection strings are never activity inputs.

## Statement and parameter policy

- Single statement only; reject multi-statement text (non-trailing `;`).
- Execute surface after stripping a leading SQL comment block: accept heads
  `INSERT`, `UPDATE`, `DELETE`, `MERGE`, `REPLACE`, `TRUNCATE`, `CREATE`,
  `ALTER`, `DROP`. Reject READ heads (`SELECT` / `WITH`) — use
  `nexus.sql.query`. Reject `CALL` / `EXEC` / `EXECUTE`, transaction control
  (`BEGIN` / `COMMIT` / `ROLLBACK` / `SAVEPOINT`), session/pragmas
  (`SET` / `USE` / `ATTACH` / `PRAGMA` / …), and privilege DDL
  (`GRANT` / `REVOKE`).
- Parameters are a JSON object (named) or array (positional) with the same
  structural bounds as SQL query / HTTP JSON.
- `max_rows_affected` default 10000 (0..1_000_000) caps accepted fixture /
  provider row counts in summary output.

## Idempotency guidance

- Retries must reuse the trusted host `operation_id`.
- Optional author `idempotency_key` (Identifier) documents a business dedupe
  token for providers that support it; mocks may pin and echo it.
- DDL authors should prefer `IF NOT EXISTS` / `IF EXISTS` shapes; DML authors
  should use natural keys or an idempotency key so retries are safe.
- Output `status` closes the effect story: `applied`, `already_applied`,
  `rejected`, or `ambiguous` (provider accepted or uncertain before a transport
  failure — do not invent exactly-once delivery).

## Outputs and privacy

Output is acceptance metadata only: `operation_id`, `execution_mode`, `status`,
`rows_affected`, and optional echoed `idempotency_key`. Raw row payloads and
result sets are not Temporal history outputs. Caller-authored statement text can
still contain secrets; summary outputs are not a general secret detector.

## Mock fixtures and runtime boundary

Mock mode requires a fixture digest and exact match on statement + parameters
(and idempotency key when the fixture pins one) for the connection revision.
Fixtures never fall back to a live database. Live mode remains a closed
forbidden path until a separate live-SQL task lands. Execute fixtures are a
separate document kind from query READ fixtures (`sql-execute-mock-fixture-v1`).

## Designer and graph.v1

The Designer Activity palette lists SQL Execute as a **proof.v1** entry
(`proofOnly: true`). Visual `sql_execute` nodes serialize to wire `activity`
with the pinned `SQL_EXECUTE_ACTIVITY_REF` and forced `execution_mode: "mock"`.
ADR 0073 `graph.v1` stays HTTP-mock-only. Do not embed credentials in
`input_mapping`.

## Non-goals

- Live driver dial, DNS, TLS DB egress, production secret vaults
- Widening ADR 0073 graph.v1 activity kinds
- Staging/Prod builtin palette visibility
- Claiming production-provider or browser F08-A01–A05 acceptance from fake ports
- Changing SQL query READ contracts (ADR 0076) or JSON/calendar connectors

See [sql-execute-activity.md](../sql-execute-activity.md).
