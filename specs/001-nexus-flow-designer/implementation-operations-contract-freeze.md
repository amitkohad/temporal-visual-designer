# Implementation evidence: F10-T01 contract freeze remainder

## Scope delivered

- **F10-T01 (complete):** Ownership-path packaging under
  `nexusflow/modules/10-operations-portability/contracts/` with explicit
  F10-A01–A05 mapping, JSON fixtures, and recovery-responsibility freeze.
- Authoritative models remain in `nexusflow.modules.operations_portability.types`
  (snake_case import package). Numbered path is ownership/docs/fixtures only.
- Protocols `PlacementResolver`, `AdmissionPolicy`, `ReadinessReporter`,
  `DrainController` (and existing `DiagnosticsPort`) are `@runtime_checkable`
  with assert helpers; fake adapters satisfy them.
- `RecoveryResponsibility` documents definitions/artifacts/tasks/activations/
  pinned_work retention across drain/restart (F10-A03 / FR05).
- No provisioning APIs.

## Paths

| Path | Role |
|---|---|
| `nexusflow/modules/10-operations-portability/contracts/` | Ownership freeze + fixtures |
| `nexusflow/modules/operations_portability/types.py` | RecoveryResponsibility + runtime_checkable ports |
| `nexusflow/modules/operations_portability/protocol_asserts.py` | Conformance helpers |
| `nexusflow/tests/operations_portability/test_contracts.py` | Shape + fixture + Protocol acceptance |
| [ADR 0072](../../docs/decisions/0072-operations-portability-contracts.md) | Cross-link |

## Verification

```sh
uv run pytest -q nexusflow/tests/operations_portability/
uv run ruff check nexusflow/modules/operations_portability/ \
  nexusflow/tests/operations_portability/
uv run mypy nexusflow/modules/operations_portability/
```

Observed: **20 passed**; ruff + mypy clean.

## Non-claims

- Does not close F10-T02–T06 (backend/adapters/suites/integration/verification).
- Does not provision Temporal namespaces, worker pools, or Azure resources.
- Does not claim production capacity / RTO / RPO targets.
