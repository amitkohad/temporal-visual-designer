# Implementation evidence: Local BindingRevision store (F09-T02b)

## Scope delivered

- **F09-T02b (partial):** Persist bounded immutable organization/environment/project-scoped `BindingRevision` snapshots with canonical digests, verified actor/time, monotonic project-local sequences, atomic quotas, exact retries, integrity-verified reads, and additive SQLite storage (`SQLiteBindingRepository` / `BindingService`).
- **Signed HTTP:** Administrator PUT/detail/list under fresh `connection.manage`; metadata-only responses; absent project allowed for pre-import preparation; missing provider returns sanitized 503 after permission checks.
- **Local-demo:** Explicit `SQLiteBindingRepository` on `.nexusflow-local/bindings.db` via `ApiBackend.bindings`.
- Domain unit tests cover retries/restart/isolation/pagination, concurrent connections/quota, embedded-secret rejection, fresh authorization + metadata-only service surface, corruption fail-closed, and runtime-checkable `BindingRepositoryPort`. Signed API tests cover put/get/retry, project-scoped cursor pagination, grant revocation, and missing-provider 503.

Parents F09-T02b / T03 / T04b / T05b / T06 and NF-T013b remain open. Activation still pins `configuration_revision` only; `binding_revision_id` on the active pointer, Admin UI, secure transfer, production providers, and full F09-A browser acceptance remain open.

## Paths

| Path | Role |
|---|---|
| `nexusflow/modules/package_promotion/bindings.py` | SQLite store + BindingService |
| `nexusflow/modules/package_promotion/binding_types.py` | Write coercion for JSON list→tuple |
| `nexusflow/apps/api.py` | PUT/GET/list `/projects/{id}/bindings...` |
| `nexusflow/apps/api_backend.py` | `bindings` port + `binding_service` |
| `nexusflow/apps/local_bootstrap.py` | local-demo `bindings.db` |
| `nexusflow/tests/package_promotion/test_bindings.py` | Domain acceptance |
| `nexusflow/tests/api/test_bindings.py` | Signed HTTP acceptance |
| `docs/environment-bindings.md` | Walkthrough |
| `docs/api.md` | Route contract |
| [ADR 0080](../../docs/decisions/0080-package-trust-bindings.md) | Prior contract freeze |

## Verification

```sh
uv run pytest nexusflow/tests/package_promotion/test_bindings.py \
  nexusflow/tests/package_promotion/test_binding_contracts.py \
  nexusflow/tests/api/test_bindings.py -q
uv run ruff check nexusflow/modules/package_promotion/bindings.py \
  nexusflow/modules/package_promotion/binding_types.py \
  nexusflow/apps/api.py nexusflow/apps/api_backend.py \
  nexusflow/apps/local_bootstrap.py \
  nexusflow/tests/package_promotion/test_bindings.py \
  nexusflow/tests/api/test_bindings.py
uv run ruff format --check nexusflow/modules/package_promotion/bindings.py \
  nexusflow/modules/package_promotion/binding_types.py \
  nexusflow/apps/api.py nexusflow/apps/api_backend.py \
  nexusflow/apps/local_bootstrap.py \
  nexusflow/tests/package_promotion/test_bindings.py \
  nexusflow/tests/api/test_bindings.py
uv run mypy nexusflow/modules/package_promotion/bindings.py \
  nexusflow/modules/package_promotion/binding_types.py
```

Focused domain tests: 7 passed. Focused signed API tests: 4 passed. Contract tests: 6 passed (unchanged freeze). Ruff lint/format and mypy pass on the touched sources. `git diff --check` passes.

## Non-claims

- No activation-pointer schema change to pin `binding_revision_id`.
- No secure Dev→UAT/Prod package-transfer automation.
- No Azure / Key Vault / blob / live Entra production providers.
- No Admin/Promote/Prod BindingRevision UI or full F09-A01–A06 browser acceptance.
- No Temporal integration that consumes BindingRevision at materialization/activation (orthogonal configuration readiness path unchanged).
