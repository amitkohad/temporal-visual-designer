# Implementation evidence: Secure package transfer (contract + local/fake-port)

## Scope delivered

### Contract freeze (prior)

- **F09-T01b / F09-T05b / NF-T013b (partial):** ADR 0082 freezes secure cross-environment package transfer operation identity, dual-scope authorization (`package.export` source + `package.import` target), same-organization / distinct-environment policy, and non-activation guarantees.
- Protocol/types/fixtures: `SecurePackageTransferRequest`, `SecurePackageTransferReceipt` (`state=staged`), `SecurePackageTransferPort`.

### Local/fake-port implementation (this slice)

- **F09-T02b / T04b / T05b / NF-T013b (partial):** `SecurePackageTransferService` exports from the source release, stages into the target `PackageImportRepository`, and records an immutable organization-scoped transfer receipt for exact retries.
- Dual-scope authz on every transfer; same-org / distinct-env enforced; receipt `state` always `staged` (never activates or materializes).
- Signed HTTP: `POST /package-transfers`, `GET /package-transfers/{operation_id}` on the source environment prefix; body includes `target_environment_id`.
- Local-demo: `package-transfers.db` via `ApiBackend.package_transfers` / `SQLiteTransferRepository`.
- Domain + signed API tests with fake exporter / SQLite imports+receipts.

Parents F09-T01b / T02b / T03 / T04b / T05b / T06 and NF-T013b remain open.

## Paths

| Path | Role |
|---|---|
| `docs/decisions/0082-secure-package-transfer.md` | ADR (contract freeze) |
| `nexusflow/modules/package_promotion/transfer_types.py` | Frozen models + Protocol + HTTP body |
| `nexusflow/modules/package_promotion/transfers.py` | Service + SQLite receipt store |
| `nexusflow/apps/api.py` | Signed transfer routes |
| `nexusflow/apps/api_backend.py` | `package_transfers` + service wiring |
| `nexusflow/apps/local_bootstrap.py` | local-demo `package-transfers.db` |
| `nexusflow/tests/package_promotion/test_transfer_contracts.py` | Contract acceptance |
| `nexusflow/tests/package_promotion/test_transfers.py` | Domain acceptance |
| `nexusflow/tests/api/test_package_transfers.py` | Signed HTTP acceptance |

## Verification

```sh
uv run pytest nexusflow/tests/package_promotion/test_transfer_contracts.py \
  nexusflow/tests/package_promotion/test_transfers.py \
  nexusflow/tests/api/test_package_transfers.py -q
uv run ruff check nexusflow/modules/package_promotion/transfer_types.py \
  nexusflow/modules/package_promotion/transfers.py \
  nexusflow/apps/api.py nexusflow/apps/api_backend.py \
  nexusflow/apps/local_bootstrap.py \
  nexusflow/tests/package_promotion/test_transfers.py \
  nexusflow/tests/api/test_package_transfers.py
uv run mypy nexusflow/modules/package_promotion/transfer_types.py \
  nexusflow/modules/package_promotion/transfers.py
```

## Non-claims

- No Azure / blob / Service Bus / Key Vault / live Entra multi-environment providers.
- No ProdSupport transfer UI (Promote React transfer UI landed separately; see [implementation-react-secure-transfer.md](implementation-react-secure-transfer.md)).
- No Temporal start-plan BindingRevision pin.
- No F09-A browser acceptance; mocked/domain/API tests are not production-provider acceptance.
