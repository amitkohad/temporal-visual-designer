# Blob get and put Dev builtins (TVD-22)

Status: implemented and verified against **fake ports / in-memory mock fixtures /
Vitest + jsdom**. This is **not** production Azure Blob / S3, persistent fixture
administration, Temporal worker registration, `graph.v1` widening, or browser
F08-A01–A05 acceptance.

## Contract choice

[ADR 0075](../../docs/decisions/0075-blob-activity-contracts.md) freezes
`nexus.blob.get` and `nexus.blob.put` (1.0.0) with connection pin, object key,
size limits, mock fixture digest, and summary-only outputs. Digests:

| Activity | Artifact digest |
| --- | --- |
| `nexus.blob.get` | `sha256:a86f5944891a10d2f8a25056db4b0d4d446baa2be18d0ff4636cd13df1316106` |
| `nexus.blob.put` | `sha256:35381f3fdf0a66ebee30213fe51bca17aaa4f14df6c814b332ce788abaadebe1` |

| Mode | Behavior |
| --- | --- |
| Mock (Dev palette) | Fixture digest required; Dev grant; exact key/op match; no object-store SDK |
| Live | Protocol only; missing provider fails without mock fallback |

Outputs: `operation_id`, `execution_mode`, closed `status`, optional
`content_digest` / `content_bytes` / `content_type`. Never raw bytes.

## What shipped

| Surface | Change |
| --- | --- |
| Contracts / ADR | `docs/decisions/0075-blob-activity-contracts.md`, `docs/blob-activities.md` |
| Types + adapters | `blob_types.py`, `blob_activity.py`, `blob_descriptor.py` |
| Mock fixtures | `blob_mock_types.py`, `blob_mock_scenarios.py`, `blob_mock_execution.py` |
| Builtin catalog | Dev palette registers both beside HTTP |
| Designer | Activity palette cards + configure editors; proof.v1 activity wire pins |

## Verification

```sh
uv run pytest -q \
  nexusflow/tests/connectors/test_blob_types.py \
  nexusflow/tests/connectors/test_blob_descriptor.py \
  nexusflow/tests/connectors/test_blob_mock_execution.py \
  nexusflow/tests/connectors/test_blob_get_activity.py \
  nexusflow/tests/connectors/test_blob_put_activity.py \
  nexusflow/tests/connectors/test_builtin_catalog_mvp.py
cd web && npx vitest run src/activity-palette.test.ts src/blob-edit.test.ts \
  src/workflow-edit.test.ts src/project-projection.test.ts
```

## Digest / format follow-up (TVD blob mock digest)

`blob_scenario_digest` and `StaticBlobMockScenarios` now take an explicit
`max_bytes` (default `HARD_MAX_BYTES` = 4 MiB) so fixture digests for bodies
above the 1 MiB executor default still match when the executor ceiling is raised.
`BlobMockExecutor` passes `self.max_bytes` into digest comparison.

Recorded locally on the follow-up branch: **59** blob pytest cases green
(`test_blob_mock_execution` + get/put/types); **46** Vitest cases green on
`workflow-edit` / `project-projection` / `blob-edit`.

```sh
uv run pytest -q nexusflow/tests/connectors/test_blob_mock_execution.py \
  nexusflow/tests/connectors/test_blob_types.py \
  nexusflow/tests/connectors/test_blob_get_activity.py \
  nexusflow/tests/connectors/test_blob_put_activity.py
cd web && npx vitest run src/workflow-edit.test.ts \
  src/project-projection.test.ts src/blob-edit.test.ts
```

Honest limits for this follow-up: pure mock-executor + Vitest wire/projection
coverage only — not Temporal registration, live object stores, or browser
acceptance.

## Not verified / remaining

- Live Azure Blob / S3 / GCS providers and secret resolution
- Persistent blob fixture SQLite / Connections admin UI
- Temporal proof/graph worker registration for blob activities
- `graph.v1` allow-list widening (ADR 0073 remains HTTP-mock-only)
- Full F08-A01–A05 browser/production acceptance
