# ADR 0077: JSON map / transform activity (pure Dev builtin)

Status: accepted for a typed, deterministic JSON field-mapping activity,
content-addressed descriptor, optional mock expected-result digest, and
Designer palette authoring. Temporal worker registration and `graph.v1`
widening remain separate work.

## Decision

Ship `nexus.json.map@1.0.0` as a Dev-only `BuiltinActivityCatalog` entry beside
HTTP, blob, and SQL. It is a **pure** activity: no connection requirements, no
network, no credentials. Authors supply a JSON object `source` and an ordered
list of field mappings that select, rename, and place values into a new result
object using JSON Pointer paths.

Business input never selects scope or operation ID. Output includes
`operation_id`, `execution_mode`, `field_count`, and the bounded `result`
object (the mapped payload for downstream steps). Source and result share the
HTTP JSON structural bounds (tree, depth 32, 10,000 nodes, 1 MiB canonical
UTF-8). At most 50 mappings; each path is a non-empty JSON Pointer
(`^(/([^/~]|~0|~1)+)+$`). Duplicate target paths are rejected. Missing source
paths fail closed with a non-retryable error.

## Mock-first boundary

`execution_mode: mock` requires `fixture_digest`, the content digest of the
canonical expected `result` object. After transforming, the adapter compares
digests; mismatch raises `fixture_mismatch`. `execution_mode: live` forbids a
fixture digest and returns the transform without an expected-output pin — still
no network. There is no silent mock→live fallback.

## Descriptor identity

Metadata kind `json-map-activity-contract`. `ActivityRef.artifact_digest` hashes
canonical contract metadata without a self-referential digest field. Capability
`connector.json.map.v1` is declared, not claimed as currently hosted.
`connection_requirements` is empty. `execution_policy` uses
`timeout_seconds=30`, `maximum_attempts=1`. Pinned digest:
`sha256:756d2a602df6a369bdef013533500b66a1950eac5794f75eda7bb3fe5ed0a2c5`.

## Remaining scope

Temporal proof/graph worker registration, graph.v1 allow-list widening, nested
array wildcards, JMESPath/JSONPath dialects, and expression bindings remain
open. Designer Activity palette + configure are in scope for the accompanying
increment on proof.v1 only.
