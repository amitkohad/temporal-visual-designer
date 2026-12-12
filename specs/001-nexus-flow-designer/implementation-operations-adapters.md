# Implementation evidence: F10-T03 synthetic provider conformance adapters

## Scope delivered

- **F10-T03 (complete for synthetic/fake providers):** Provider conformance
  bindings under ownership-path `nexusflow/modules/10-operations-portability/adapters/`
  and import package `nexusflow.modules.operations_portability.adapters`.
- `bind_fake_providers()` / `FakeProviderBindings` wires placement, admission,
  readiness/drain, and diagnostics adapters that satisfy frozen Protocols.
- F10-A04: fixture execution through bindings without Azure/OTel SDK imports;
  diagnostics correlate without secret fixtures; no infrastructure files.
- Prior **F10-T03-synthetic-diagnostics** (`MemoryDiagnostics`) remains the
  diagnostics adapter used by the bundle.

## Paths

| Path | Role |
|---|---|
| `nexusflow/modules/operations_portability/adapters/conformance.py` | Binding helper |
| `nexusflow/modules/operations_portability/adapters/__init__.py` | Public exports |
| `nexusflow/modules/10-operations-portability/adapters/README.md` | Ownership map |
| `nexusflow/tests/operations_portability/test_adapters.py` | F10-A04 conformance |

## Verification

```sh
uv run pytest -q nexusflow/tests/operations_portability/
uv run ruff check nexusflow/modules/operations_portability/ \
  nexusflow/tests/operations_portability/
uv run mypy nexusflow/modules/operations_portability/
```

Observed: **32 passed**; ruff + mypy clean.

## Non-claims

- No Azure Monitor / App Insights / OpenTelemetry exporters.
- No Bicep/Terraform/Helm/ARM infrastructure files.
- No production secret/identity/artifact cloud adapters.
- Production cloud adapters and SC-06 numeric sizing remain open (F10-T06
  verification records the production gate as pending).
