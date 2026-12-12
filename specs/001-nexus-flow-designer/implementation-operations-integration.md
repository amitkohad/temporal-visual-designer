# Implementation evidence: F10-T05 disposable-runtime integration

## Scope delivered

- **F10-T05 (complete for disposable + fakes):** Ownership-path
  `nexusflow/modules/10-operations-portability/integration/` assembles provider
  ports with fake identity/registry/task stubs and a disposable Temporal harness.
- `assemble_operations_integration()` composes `bind_fake_providers` with
  `FakeIdentityPort` / `FakeRegistryPort` / `FakeTaskPort`.
- `open_disposable_runtime` + `placement_worker` use
  `WorkflowEnvironment.start_local` (Temporal CLI via `NEXUSFLOW_TEMPORAL_CLI`
  or `temporal` on PATH). Smoke workflow runs on the trusted placement queue;
  worker restart after drain/restart preserves pins (F10-A03).
- Always-on assembly suite covers F10-A01–A05 without Temporal; disposable suite
  is `@pytest.mark.integration`.
- No Azure/cloud infrastructure, provisioning APIs, or invented production SLOs.

## Paths

| Path | Role |
|---|---|
| `nexusflow/modules/10-operations-portability/integration/README.md` | Ownership index |
| `nexusflow/modules/operations_portability/integration/assembly.py` | Fake-port assembly |
| `nexusflow/modules/operations_portability/integration/disposable.py` | Disposable Temporal harness |
| `nexusflow/tests/operations_portability/test_integration_assembly.py` | Always-on A01–A05 |
| `nexusflow/tests/operations_portability/test_integration_disposable.py` | Integration A01–A05 + restart |

## Verification

```sh
uv run pytest -q nexusflow/tests/operations_portability/
uv run pytest -q -m integration nexusflow/tests/operations_portability/test_integration_disposable.py
```

Observed: **39 passed, 1 deselected** (default `not integration`); disposable
suite **1 passed** with local Temporal CLI 1.10.2 (no live infra).

## Non-claims

- Does not close production sizing gate (F10-T06 verification records it as pending).
- Does not claim production-provider or cloud Temporal acceptance.
- Does not invent SC-06 numeric capacity/RTO/RPO targets.
