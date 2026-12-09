# JSON map / transform activity (Dev mock-first)

Walkthrough for ADR 0077. `nexus.json.map` reshapes a JSON object between
workflow steps: select fields, rename them, and map JSON Pointer paths into a
new result object. The transform is pure and deterministic — no connections,
secrets, or network.

## Authoring inputs

| Field | Meaning |
| --- | --- |
| `source` | JSON object to reshape (bounded tree / 1 MiB) |
| `mappings` | Ordered list of `{ source_path, target_path }` JSON Pointers (1..50) |
| `execution_mode` | `mock` (Dev palette) or `live` |
| `fixture_digest` | Required for mock: `sha256` of the expected canonical `result` |

## Outputs

| Field | Meaning |
| --- | --- |
| `operation_id` | Trusted host operation identity |
| `execution_mode` | `mock` or `live` |
| `field_count` | Number of mappings applied |
| `result` | Mapped JSON object (same structural bounds as `source`) |

## Designer

Activity palette **JSON map** inserts a proof.v1 activity node (ADR 0073 keeps
`graph.v1` HTTP-mock-only). Configure collects source JSON, mappings, and
optional mock expected-result digest.

## Digest pin

`sha256:756d2a602df6a369bdef013533500b66a1950eac5794f75eda7bb3fe5ed0a2c5`

## Limits

Not Temporal worker registration, graph.v1 widen, JMESPath/JSONPath, array
wildcards, or SQL execute.
