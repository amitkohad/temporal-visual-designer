# Blob get and put activities (Dev mock-first)

Walkthrough for ADR 0075. Two Dev builtins — `nexus.blob.get` and
`nexus.blob.put` — let authors pin a blob connection revision, object key,
size limit and mock fixture. Activity results stay summary-only so Temporal
history never stores raw file bytes.

## Authoring inputs

| Field | Get | Put |
| --- | --- | --- |
| `connection_id` / `connection_revision` | required pin | required pin |
| `execution_mode` | `mock` (Dev palette) or `live` | same |
| `fixture_digest` | required for mock | required for mock |
| `object_key` | store key / relative path | store key / relative path |
| `max_bytes` | read ceiling (default 1 MiB) | write ceiling |
| `content_digest` / `content_bytes` | — | required payload pin (no raw bytes) |
| `content_type` | optional expect | optional declared MIME |

Object keys are 1..1024 printable characters without `..` path segments, NUL, or
backslash. Size limits are 1..4,194,304 bytes.

## Summary outputs

| Field | Meaning |
| --- | --- |
| `operation_id` | Trusted host operation identity |
| `execution_mode` | `mock` or `live` |
| `status` | get: `found` / `not_found` / `rejected`; put: `written` / `conflict` / `rejected` |
| `content_digest` | `sha256:…` when content is known |
| `content_bytes` | size only |
| `content_type` | optional bounded MIME |

## Mock fixtures

Host-provided in-memory scenarios match on scope, connection revision, operation
(`get`/`put`), object key and fixture digest. Get scenarios may hold private
payload bytes for digest/size projection; those bytes never appear in the
activity output. Put scenarios verify the authored content digest/size.
Fixture digests are hashed under the executor’s `max_bytes` ceiling (hard max
4 MiB), so bodies above the 1 MiB default still match when that ceiling is
raised.

## Designer

Activity palette entries **Blob get** and **Blob put** insert proof.v1 activity
nodes (ADR 0073 keeps `graph.v1` HTTP-mock-only). Configure forms collect
connection pin, object key, max bytes and fixture digest. Live object-store
egress is not enabled from the palette.

## Limits

This walkthrough does not cover production Azure Blob / S3 providers, persistent
fixture administration, Temporal worker registration or SQL connectors.
