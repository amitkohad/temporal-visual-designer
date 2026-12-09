# JSON map / transform Activity palette (TVD-25)

Status: implemented and verified against **fake ports / pure adapter tests /
Vitest + jsdom**. This is **not** Temporal proof-worker registration, graph.v1
widen, JMESPath/JSONPath dialects, array wildcards, or SQL execute.

## Contract choice

[ADR 0077](../../docs/decisions/0077-json-map-activity.md) freezes
`nexus.json.map@1.0.0` for deterministic JSON Pointer field mapping with:

- Pure transform: empty `connection_requirements`, no credentials or network
- Ordered `{ source_path, target_path }` mappings (1..50)
- Mock `fixture_digest` pins the canonical expected `result` digest
- Bounded source/result trees (HTTP JSON structural limits)
- Designer palette entry marked `proofOnly: true` (ADR 0073 stays HTTP-only)

Digest pin:

`sha256:756d2a602df6a369bdef013533500b66a1950eac5794f75eda7bb3fe5ed0a2c5`

## What shipped

| Surface | Change |
| --- | --- |
| ADR / guide | `docs/decisions/0077-json-map-activity.md`, `docs/json-map-activity.md` |
| Activity contracts | `json_map_types.py`, `json_map_descriptor.py`, `json_map_activity.py` |
| Builtin catalog | Dev `_FACTORIES` includes JSON map beside HTTP/blob/SQL |
| Designer | Palette `json_map`, `JsonMapStepEditor`, wire/projection helpers |

## Verification

```sh
uv run pytest -q \
  nexusflow/tests/connectors/test_json_map_types.py \
  nexusflow/tests/connectors/test_json_map_descriptor.py \
  nexusflow/tests/connectors/test_json_map_activity.py \
  nexusflow/tests/connectors/test_builtin_catalog_mvp.py
cd web && npx vitest run src/activity-palette.test.ts \
  src/workflow-edit-graph.test.ts src/project-projection.test.ts
```

Recorded locally this turn: **37** pytest cases green; **57** Vitest cases green
on the suites above.

## Not verified / remaining

- Temporal `proof_dispatch` / worker registration for `nexus.json.map`
- graph.v1 activity widen (intentionally not done)
- Expression bindings / JMESPath / array wildcards
- Full F08-A01–A05 browser/production acceptance
