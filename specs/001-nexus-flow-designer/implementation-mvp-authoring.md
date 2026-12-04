# MVP thin slice: graph.v1 authoring validation and built-in HTTP descriptor (WP-B)

Scope: F03-T002c and F08-T05s, backend only, against the frozen contracts in
`nexusflow/contracts/graph.py` and the golden fixtures in `nexusflow/tests/fixtures/mvp_slice/`
(ADR 0073, status proposed). Fake-port tests only: no live HTTP, no production provider and no
browser acceptance is claimed.

## F03-T002c: slice graph validation

- `nexusflow/modules/designer_forms/graph_v1.py` — `validate_graph_v1(content, workflows=None)` and
  `graph_v1_workflows(content)`. Emits only the frozen `GRAPH_ISSUE_CODES`, with RFC 6901 paths
  under project content. Covers: unsupported kinds and `error_routes`, non-built-in activities,
  non-`mock` execution mode, HTTP node input (extra fields, deep path/body limits, pinned
  timeout/attempt policy), managed approval task shape, decision rules/operands/default branch,
  literal typing against the workflow input schema, operand dominance (a `status_code` operand
  needs a dominating built-in HTTP node; an `approval_outcome` operand needs a dominating approval
  with `on_reject: continue`), port shapes, reachability and terminal paths, depth-1 fork/join
  pairing with branch bodies limited to activity/approval chains, and the graph size limits.
- `AuthoringValidator(catalog, graph_v1="off" | "auto" | "always")` composes the strict rules with
  the foundation checks, dedupes by (path, code) and lets a located graph.v1 node error replace the
  generic activity-schema error for the same node. Default `off` leaves `proof.v1` authoring
  behavior byte-for-byte unchanged; `auto` applies the rules to workflows that contain a
  decision, parallel or join node.
- Tests: `nexusflow/tests/designer_forms/test_graph_v1.py` (every `invalid/` fixture matches
  `expected.json` exactly; both valid fixtures yield no issues; nesting, dominance, typing,
  policy, approval-key and limit cases) and
  `nexusflow/tests/connectors/test_builtin_catalog_mvp.py` (publication blocked for every
  invalid fixture through a real `ProjectService`).

## F08-T05s: built-in HTTP descriptor in the Dev palette

- `nexusflow/modules/connectors/builtin_catalog.py` — `BuiltinActivityCatalog(scope, inner)`:
  `palette(query)` lists `nexus.http.json` for Dev only; `descriptor` and `resolve` serve it (no
  Python artifact, `ResolvedArtifact(ref)`) only in Dev and only for the exact pinned digest
  (`HTTP_JSON_ACTIVITY_REF`); everything else is answered by `inner` unchanged.
- Tests: `nexusflow/tests/connectors/test_builtin_catalog_mvp.py` (Dev-only palette, identity equal
  in a fresh interpreter, resolution without an artifact, wrong digest/other scope fall through,
  slice project publishes through `ProjectService` with only the built-in pinned).

## Remaining (not part of this change)

- Wiring in `nexusflow/apps/**` (WP-I): wrap `ScopedCatalog` in `BuiltinActivityCatalog`, build
  `AuthoringValidator(..., graph_v1="auto")`, merge `palette()` into the `/activities` route.
- Activation readiness and descriptor pin for `graph.v1` (RT-T03q, WP-A).
- Browser/system acceptance (NF-T016c/d).

## Verification

`ruff check nexusflow`, `pytest -m 'not integration'` (all green), mypy reports no errors in the
touched modules (the 20 pre-existing errors elsewhere are unchanged).
