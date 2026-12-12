# Implementation evidence: Local/fake ADR 0080 production provider ports

## Scope delivered

- **F09-T02b / T04b / T05b / NF-T013b (partial):** Local/fake adapters for the three remaining ADR 0080 production provider Protocols (BindingRepository already landed as F09-T02b-binding-store):
  - `MemoryArtifactStore` + `CatalogArtifactStore` (`ArtifactStorePort`)
  - `MemorySecretReferenceResolver` + `LocalFileSecretReferenceResolver` (`SecretReferenceResolverPort`) — refs resolve to `PrivateCredentialHandle`; material never appears in `repr` / errors
  - `StaticWorkerCapabilities` (`WorkerCapabilityPort`) — runtime + capability allow-list discovery
- Conformance tests against runtime-checkable Protocols, including a composition with `SQLiteBindingRepository`.

Parents F09-T01b / T02b / T03 / T04b / T05b / T06 and NF-T013b remain open. Azure / Key Vault / live Entra production providers and full F09-A remain open.

## Paths

| Path | Role |
|---|---|
| `nexusflow/modules/package_promotion/artifacts.py` | Artifact store adapters |
| `nexusflow/modules/package_promotion/secret_references.py` | Secret-reference resolvers |
| `nexusflow/modules/package_promotion/worker_capabilities.py` | Capability discovery |
| `nexusflow/tests/package_promotion/test_provider_ports.py` | Conformance acceptance |
| `docs/decisions/0080-package-trust-bindings.md` | Cross-link |

## Verification

```sh
uv run pytest nexusflow/tests/package_promotion/test_provider_ports.py \
  nexusflow/tests/package_promotion/test_binding_contracts.py -q
uv run ruff check nexusflow/modules/package_promotion/artifacts.py \
  nexusflow/modules/package_promotion/secret_references.py \
  nexusflow/modules/package_promotion/worker_capabilities.py \
  nexusflow/tests/package_promotion/test_provider_ports.py
uv run mypy nexusflow/modules/package_promotion/artifacts.py \
  nexusflow/modules/package_promotion/secret_references.py \
  nexusflow/modules/package_promotion/worker_capabilities.py
```

## Non-claims

- No Azure Blob / Key Vault / live Entra adapters.
- No React / F09-A browser acceptance.
- No transfer or start-plan changes.
- Local file secret map may persist material on disk for Dev; it must never echo material through Protocol errors or `PrivateCredentialHandle.__repr__`.
- Catalog artifact adapter is optional composition over the existing destination catalog; it is not a production blob provider.
