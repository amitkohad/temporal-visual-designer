# ADR 0075: Blob get/put activity contracts (mock-first)

Status: accepted for typed Dev authoring contracts, content-addressed descriptors,
in-memory mock ports and status/summary-only outputs. Live object-store SDKs,
persistent fixture administration, Temporal worker registration and `graph.v1`
widening remain separate work.

## Decision

Ship two built-in activities, `nexus.blob.get` and `nexus.blob.put` (version
`1.0.0` each), as Dev-only `BuiltinActivityCatalog` entries beside
`nexus.http.json`. Connection kind is `blob` (`connection_requirements: ["blob"]`).
Capabilities are `connector.blob.get.v1` and `connector.blob.put.v1` (declared,
not claimed as currently hosted).

Business input carries connection ID/revision, explicit live/mock mode, optional
fixture digest, object key/path, and size limits. Scope and operation ID remain
trusted host arguments and are forbidden as input fields. Mock mode requires a
fixture digest; live mode forbids one. Put pins `content_digest` and
`content_bytes` — raw payload bytes are never business input or activity output.

Outputs are summary-only for Temporal history: operation ID, execution mode,
closed status, content digest and byte size (and optional bounded content type).
Never map fixture/provider bodies into activity output.

## Mock-first boundary

In-memory `BlobMockScenario` fixtures are host configuration keyed by scoped
connection revision. Scenario digests hash versioned canonical definitions
(including private payload base64 for get fixtures) without embedding
operation IDs. `BlobMockExecutor` requires a trusted Dev grant, exact digest
match and exact key/op match; it performs no object-store SDK, DNS or socket
I/O. Live executor ports exist as Protocols only; missing providers fail
without mock fallback.

Default size ceiling is 1 MiB; hard bound is 4 MiB. Oversize fixtures and
declared put sizes raise closed non-retryable errors. Mock failures never imply
external delivery; live put uncertainty may set `delivery_may_have_occurred`
only when a live provider is later wired.

## Descriptor identity

Each activity has content-addressed metadata (`blob-get-activity-contract` /
`blob-put-activity-contract`). `ActivityRef.artifact_digest` hashes the
canonical metadata document without a self-referential digest field. Descriptors
are metadata only: no Python artifact, no default live registration, no
`graph.v1` allow-list change (ADR 0073 remains HTTP-mock-only).

## Remaining scope

Persistent blob fixture SQLite/admin APIs, Connections registry persistence,
production Azure/S3 providers, secret resolution, Temporal proof dispatch
registration and Designer Connections administration for blob remain open.
Designer Activity palette cards and mock-first configure forms are in scope for
the accompanying increment; they author proof.v1 activity nodes and do not claim
`graph.v1` or browser F08-A01–A05 acceptance.
