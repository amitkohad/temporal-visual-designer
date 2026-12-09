# ADR 0076: SQL query activity (parameterized reads)

Status: accepted for mock-first Dev contracts, connection metadata, fixtures, and
Designer palette configuration. Live database egress and SQL execute/writes remain
open (separate tasks).

## Decision

Add `nexus.sql.query@1.0.0` as a content-addressed activity contract for
**parameterized READ queries**. Capability id `connector.sql.query.v1`. Connector
type `sql`. This increment freezes authoring/input/output identity, opaque
connection metadata, mock fixture digests, and Designer configuration without
embedding credentials in the graph.

Business inputs contain `connection_id`, `connection_revision`, `execution_mode`,
mock `fixture_digest`, `statement`, `parameters`, and result limits (`max_rows`,
`max_cell_chars`). Scope and operation ID are trusted host arguments and are
forbidden as business fields. Credentials, DSNs with passwords, driver options,
and arbitrary connection strings are never activity inputs.

## Statement and parameter policy

- Single statement only; reject multi-statement text (non-trailing `;`).
- READ-only surface: accept `SELECT` / `WITH`…`SELECT` shapes after stripping a
  leading SQL comment block; reject writes and DDL (`INSERT`, `UPDATE`, `DELETE`,
  `MERGE`, `REPLACE`, `TRUNCATE`, `DROP`, `ALTER`, `CREATE`, `GRANT`, `REVOKE`,
  `CALL`, `EXEC`, `EXECUTE`, and similar).
- Parameters are a JSON object (named) or array (positional). No string
  concatenation of values into `statement`. Bound structural size matches HTTP
  JSON body limits (depth 32, 10,000 nodes, 1 MiB encoded).
- Result limits: `max_rows` default 100 (1..1000); `max_cell_chars` default 256
  (1..4096). Mock fixtures honor the authored limits as metadata only.

## Outputs and privacy

Output is summary-only: `operation_id`, `execution_mode`, `row_count`, and
`columns` (ordered column names). Raw row payloads are not Temporal history
outputs in this contract. Caller-authored statement/parameter text can still
contain secrets; summary outputs are not a general secret detector.

## Connection metadata

`SQLConnectionWrite` stores `driver` (`postgres` | `mysql` | `sqlite` | `mssql`),
canonical host, port, database name, and optional opaque `secret_reference`.
Public metadata exposes identity, digests, `driver`, and `has_secret_reference`
only — never host, database, or secret values. Definitions are not reachability
proofs and perform no DNS/socket/driver dial.

## Mock fixtures and runtime boundary

Mock mode requires a fixture digest and exact match on statement + parameters for
the pinned connection revision. Fixtures never fall back to a live database.
This increment implements mock execution only. Live mode remains a closed
forbidden path until a separate live-SQL task lands.

## Designer and graph.v1

The Designer Activity palette lists SQL Query as a **proof.v1** entry
(`proofOnly: true`). Visual `sql` nodes serialize to wire `activity` with the
pinned `SQL_QUERY_ACTIVITY_REF` and forced `execution_mode: "mock"`. ADR 0073
`graph.v1` stays HTTP-mock-only; SQL steps are rejected there with
`unsupported_activity` until a deliberate widen. Do not embed credentials in
`input_mapping`.

## Non-goals

- SQL execute / writes / DDL as a supported activity
- Live driver dial, DNS, TLS DB egress, production secret vaults
- Widening ADR 0073 graph.v1 activity kinds or decision operands on SQL outputs
- Staging/Prod builtin palette visibility
- Claiming production-provider or browser F08-A01–A05 acceptance from fake ports

See [sql-query-activity.md](../sql-query-activity.md).
