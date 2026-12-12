# Implementation evidence: Package trust + BindingRevision contract freeze (F09-T01b)

## Scope delivered

- **F09-T01b (partial):** Freeze BindingRevision models, trust/provenance boundary, and production provider Protocols (artifact store, binding repository, secret-reference resolver, worker capability) per ADR 0080.
- Contract tests validate positive fixtures, reject blank/duplicate declarations, reject embedded secret fields/values, and confirm runtime-checkable ports.
- Narrow T01b wording: local materialization CAS remains T01g/ADR 0034; this freeze covers remaining trust/bindings/production-provider contracts. Secure transfer automation is explicitly deferred.

Parents F09-T01b / T02b / T03 / T04b / T05b / T06 and NF-T013b remain open.

## Paths

| Path | Role |
|---|---|
| `docs/decisions/0080-package-trust-bindings.md` | ADR |
| `docs/environment-bindings.md` | Walkthrough boundary |
| `nexusflow/modules/package_promotion/binding_types.py` | Frozen models + Protocols |
| `nexusflow/tests/package_promotion/test_binding_contracts.py` | Contract acceptance |

## Verification

```sh
uv run pytest nexusflow/tests/package_promotion/test_binding_contracts.py -q
uv run ruff check nexusflow/modules/package_promotion/binding_types.py nexusflow/tests/package_promotion/test_binding_contracts.py
uv run ruff format --check nexusflow/modules/package_promotion/binding_types.py nexusflow/tests/package_promotion/test_binding_contracts.py
uv run mypy nexusflow/modules/package_promotion/binding_types.py
```

## Non-claims (at freeze time)

- No BindingRevision persistence, admin HTTP, or activation pointer schema change in this freeze PR. Local store/HTTP landed later as F09-T02b-binding-store ([evidence](implementation-binding-revision-store.md)); activation pointer `binding_revision_id` remains open.
- No secure Dev→UAT/Prod transfer automation.
- No Azure / Key Vault / blob / live Entra production providers. Local/fake port adapters landed later as F09-T02b-local-provider-ports ([evidence](implementation-local-provider-ports.md)).
- No browser or full F09-A01–A06 acceptance.
