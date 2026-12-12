# Implementation evidence: F10 synthetic diagnostics / telemetry adapters

## Scope delivered

- **F10-T02 / T03 / T04 / NF-T014 (partial):** Freeze `TelemetryEvent`, `MetricSample`, and
  runtime-checkable `DiagnosticsPort` (ADR 0084). Ship `MemoryDiagnostics` synthetic
  adapter and optional emit path on `OperationsPortabilityService`.
- F10-A04 subset: domain modules import no Azure/OTel SDK; events correlate
  scope/release/work without secret fixtures; metric labels stay bounded (no run IDs).
- Conformance tests under `nexusflow/tests/operations_portability/test_diagnostics.py`.

Parents F10-T01–T06 and NF-T014 remain open. No infra provisioning, App Insights,
capacity SLOs, or full F10-A01–A05 production close.

## Paths

| Path | Role |
|---|---|
| `docs/decisions/0084-operations-diagnostics-telemetry.md` | Contract decision |
| `nexusflow/modules/operations_portability/types.py` | Telemetry + DiagnosticsPort |
| `nexusflow/modules/operations_portability/diagnostics.py` | MemoryDiagnostics |
| `nexusflow/modules/operations_portability/service.py` | Optional emit on admit/drain/… |
| `nexusflow/tests/operations_portability/test_diagnostics.py` | Synthetic adapter acceptance |

## Verification

```sh
uv run pytest -q nexusflow/tests/operations_portability/
uv run ruff check nexusflow/modules/operations_portability/ \
  nexusflow/tests/operations_portability/
uv run ruff format --check nexusflow/modules/operations_portability/ \
  nexusflow/tests/operations_portability/
uv run mypy nexusflow/modules/operations_portability/
```

Observed: **13 passed**; ruff + mypy clean for the package.

## Non-claims

- No Azure Monitor / App Insights / OpenTelemetry exporters.
- No infrastructure manifests or namespace provisioning.
- No production capacity / RTO / RPO targets (SC-06 unresolved).
- Does not close parents F10-T02–T06 or NF-T014.
