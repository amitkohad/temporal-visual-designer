# Implementation evidence: Temporal start-plan BindingRevision pin (F09)

## Scope delivered

- **F09-T01b / T02b / T05b / NF-T013b (partial):** ADR 0083 freezes optional `binding_revision_id` on `ReleaseBinding` / `GraphReleaseBinding` with omit-null journal fingerprints.
- `ActivatedReleaseResolver` copies the activation pin and re-checks BindingRepository existence at start resolution (legacy absent still works).
- Signed `ExecutionAccepted` surfaces the pin when present; domain + signed HTTP + start-retry acceptance.

Parents F09-T01b / T02b / T03 / T04b / T05b / T06 and NF-T013b remain open.

## Paths

| Path | Role |
|---|---|
| `docs/decisions/0083-start-plan-binding-revision-pin.md` | ADR |
| `nexusflow/modules/durable_runtime/types.py` | `ReleaseBinding.binding_revision_id` |
| `nexusflow/contracts/graph.py` | `GraphReleaseBinding` + Protocol + omit-null serialize |
| `nexusflow/modules/package_promotion/service.py` | Resolver copy + start-time existence check |
| `nexusflow/modules/durable_runtime/temporal_starts.py` | Journal omit-null |
| `nexusflow/apps/api_backend.py` / `api.py` / `api_models.py` | Wire bindings; `ExecutionAccepted` pin |
| `nexusflow/tests/package_promotion/test_activation_binding_pin.py` | Domain resolve acceptance |
| `nexusflow/tests/api/test_activation_binding_pin.py` | Signed HTTP start acceptance |
| `nexusflow/tests/runtime/test_starts.py` | Retry retains first pin |
| `nexusflow/tests/graph_contracts/test_proof_unchanged.py` | Field list + fingerprint omit |

## Verification

```sh
uv run pytest nexusflow/tests/package_promotion/test_activation_binding_pin.py \
  nexusflow/tests/api/test_activation_binding_pin.py \
  nexusflow/tests/runtime/test_starts.py \
  nexusflow/tests/graph_contracts/test_proof_unchanged.py \
  nexusflow/tests/graph_contracts/test_plan.py -q
uv run ruff check nexusflow/modules/durable_runtime/types.py \
  nexusflow/modules/package_promotion/service.py \
  nexusflow/modules/durable_runtime/temporal_starts.py \
  nexusflow/modules/durable_runtime/graph_preflight.py \
  nexusflow/modules/durable_runtime/graph_workflow.py \
  nexusflow/contracts/graph.py nexusflow/apps/api_backend.py \
  nexusflow/apps/api_models.py nexusflow/apps/api.py \
  nexusflow/tests/package_promotion/test_activation_binding_pin.py \
  nexusflow/tests/api/test_activation_binding_pin.py
uv run mypy nexusflow/modules/durable_runtime/types.py \
  nexusflow/modules/package_promotion/service.py \
  nexusflow/contracts/graph.py
```

## Non-claims

- No production Key Vault / secret resolution / capability providers.
- No React Promote/ProdSupport changes beyond optional HTTP receipt field.
- No F09-A browser acceptance; mocked/domain/API tests are not production-provider acceptance.
- No secure-transfer changes.
