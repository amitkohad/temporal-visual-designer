# Implementation evidence: F10-T02 fake-port backend

## Scope delivered

- **F10-T02 (complete for fake-port acceptance):** Routing, admission, and
  lifecycle backend against in-memory fakes covering **F10-A01 / A02 / A03 / A05**.
- Ownership-path packaging: `nexusflow/modules/10-operations-portability/backend/`.
- Importable backend re-export: `nexusflow.modules.operations_portability.backend`.
- Dedicated suite `test_backend.py` (finish frees budget, env isolation, drain→drained,
  namespace migration refusal) plus existing `test_fake_port.py`.
- Prior **F10-T02-diagnostics** emit path remains part of the composed service.

No infrastructure provisioning, Azure SDK, or disposable Temporal integration
(F10-T05).

## Paths

| Path | Role |
|---|---|
| `nexusflow/modules/operations_portability/backend/` | Public fake-port backend re-exports |
| `nexusflow/modules/10-operations-portability/backend/README.md` | Ownership mapping |
| `nexusflow/modules/operations_portability/{placement,admission,lifecycle,service}.py` | Implementation |
| `nexusflow/tests/operations_portability/test_backend.py` | F10-T02 acceptance |
| `nexusflow/tests/operations_portability/test_fake_port.py` | Earlier A01–A05 fake-port cases |

## Verification

```sh
uv run pytest -q nexusflow/tests/operations_portability/
uv run ruff check nexusflow/modules/operations_portability/ \
  nexusflow/tests/operations_portability/
uv run mypy nexusflow/modules/operations_portability/
```

Observed: **28 passed**; ruff + mypy clean.

## Non-claims

- No production admission gateways or dedicated placement pools.
- No Azure / cloud SDKs or infra manifests.
- F10-T03 production adapter bindings, F10-T04 sizing worksheet, F10-T05 disposable
  Temporal integration, and F10-T06 verification.md remain open.
- F10-A04 production diagnostics backends remain under T03 (synthetic subset already landed).
