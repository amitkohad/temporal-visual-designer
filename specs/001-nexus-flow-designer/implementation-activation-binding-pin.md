# Implementation evidence: Optional BindingRevision pin on activation (F09)

## Scope delivered

- **F09-T01b (partial):** ADR 0081 freezes optional `binding_revision_id` on activation request/summary/HTTP receipt; existence via `BindingRepositoryPort`; legacy absent.
- **F09-T02b (partial):** Request/receipt/summary/readiness/API wiring; `ApiBackend.bindings` threaded into proof and graph activation readiness.
- **F09-T04b / F09-T05b / NF-T013b (partial):** Domain + signed HTTP acceptance for absent pin, happy pin + retry, missing/cross-scope pin, missing provider, conflict, and rollback recheck through local SQLite bindings + activation providers.

Parents F09-T01b / T02b / T03 / T04b / T05b / T06 and NF-T013b remain open.

## Paths

| Path | Role |
|---|---|
| `docs/decisions/0081-activation-binding-revision-pin.md` | ADR |
| `nexusflow/modules/package_promotion/types.py` | Optional request/summary field + serializers |
| `nexusflow/modules/package_promotion/readiness.py` | Existence check helper |
| `nexusflow/modules/package_promotion/repository.py` | History/detail json_extract |
| `nexusflow/apps/graph_readiness.py` | Graph activation path check |
| `nexusflow/apps/api_backend.py` | Wire `bindings` into readiness |
| `nexusflow/apps/api_models.py` / `api.py` | `ProjectActivation` + `activation_view` |
| `nexusflow/tests/package_promotion/test_activation_binding_pin.py` | Domain acceptance |
| `nexusflow/tests/api/test_activation_binding_pin.py` | Signed HTTP acceptance |

## Verification

```sh
uv run pytest nexusflow/tests/package_promotion/test_activation_binding_pin.py \
  nexusflow/tests/api/test_activation_binding_pin.py \
  nexusflow/tests/package_promotion/test_activation.py -q
uv run ruff check nexusflow/modules/package_promotion/types.py \
  nexusflow/modules/package_promotion/readiness.py \
  nexusflow/modules/package_promotion/repository.py \
  nexusflow/apps/graph_readiness.py nexusflow/apps/api_backend.py \
  nexusflow/apps/api_models.py nexusflow/apps/api.py \
  nexusflow/tests/package_promotion/test_activation_binding_pin.py \
  nexusflow/tests/api/test_activation_binding_pin.py
uv run ruff format --check nexusflow/modules/package_promotion/types.py \
  nexusflow/modules/package_promotion/readiness.py \
  nexusflow/modules/package_promotion/repository.py \
  nexusflow/apps/graph_readiness.py nexusflow/apps/api_backend.py \
  nexusflow/apps/api_models.py nexusflow/apps/api.py \
  nexusflow/tests/package_promotion/test_activation_binding_pin.py \
  nexusflow/tests/api/test_activation_binding_pin.py
uv run mypy nexusflow/modules/package_promotion/types.py \
  nexusflow/modules/package_promotion/readiness.py
```

## Non-claims

- Temporal `ReleaseBinding` / start-plan journal pin landed separately; see [implementation-start-plan-binding-pin.md](implementation-start-plan-binding-pin.md).
- No Admin/Promote/Prod BindingRevision picker or forced activate UI pin.
- No secure Dev→UAT/Prod transfer automation.
- No connection-declaration coverage requirement or secret resolution.
- No Azure / Key Vault / live Entra production providers or full F09-A browser acceptance.
