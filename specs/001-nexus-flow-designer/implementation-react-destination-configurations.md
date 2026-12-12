# Implementation evidence: React destination configurations on Promote (+ Prod rollback)

## Scope delivered

- **F09-T03 / F09-T05b (partial):** React destination-configuration client and Promote prepare/select/optional put against existing signed configuration APIs. Materialize uses the selected revision ID instead of an unverified free-typed-only stub.
- **F09-T03 / F09-T05b (partial):** Prod support rollback action wired to existing `POST .../activation` with `action: "rollback"`.
- **Local-demo host:** `LocalDemoConfigurations` wraps `SQLiteConfigurationRepository` for admin put/get/list while preserving empty `local-v1` readiness via `LocalConfigurations`.

Parents F09-T03 / F09-T05b / NF-T013b remain open. Secure package transfer, production providers, trust/binding contracts (F09-T01b/T02b), and full F09-A browser acceptance remain open.

## Paths

| Path | Role |
|---|---|
| `web/src/configuration-api.ts` | Signed client: PUT/GET/list configurations |
| `web/src/configuration-api.test.ts` | Critical-path request/parse/privacy tests |
| `web/src/Promote.tsx`, `web/src/promote.css` | List/select/put destination configs before materialize |
| `web/tests/Promote.test.tsx` | Select + put + forbidden-list paths |
| `web/src/ProdSupport.tsx` | Rollback to selected retained release |
| `web/tests/ProdSupport.test.tsx` | Rollback via injected release client |
| `nexusflow/apps/local_bootstrap.py` | `LocalDemoConfigurations` + `configurations.db` |

## APIs used (no new routes)

- `PUT|GET /projects/{id}/configurations/{configuration_revision}`
- `GET /projects/{id}/configurations`
- `POST /projects/{id}/activation` with `action: "rollback"`

## Verification

```sh
cd web && npm test -- --run src/configuration-api.test.ts tests/Promote.test.tsx tests/ProdSupport.test.tsx tests/App.test.tsx
cd web && npm run build
uv run ruff check nexusflow/apps/local_bootstrap.py
uv run ruff format --check nexusflow/apps/local_bootstrap.py
```

## Non-claims

- Fake/mocked HTTP and local-demo Hosted Dev ≠ Entra or multi-tenant production acceptance.
- `connection.manage` (organization_administrator) is required to list/put configurations; business_author alone sees a clear forbidden status and may still type `local-v1`.
- local-v1 readiness fallback is not listed in configuration history until stored via PUT.
- Secure package transfer, production artifact/binding providers, and full F09-A01–A06 browser acceptance remain open.
