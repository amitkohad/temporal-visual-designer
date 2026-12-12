# Implementation evidence: F10-T04 suites and sizing worksheet

## Scope delivered

- **F10-T04 (complete for fake-port suites):** Ownership-path
  `nexusflow/modules/10-operations-portability/tests/` indexes F10-A01–A05 suites
  and ships an explicit **sizing worksheet** with unresolved production targets.
- Suite matrix test `test_suite_matrix.py` exercises A01–A05 through
  `bind_fake_providers` and gates the worksheet’s unresolved checklist.
- Prior telemetry suite (`F10-T04-synthetic-telemetry`) remains part of the index.
- No invented capacity/RTO/RPO numbers; no infra provisioning.

## Paths

| Path | Role |
|---|---|
| `nexusflow/modules/10-operations-portability/tests/README.md` | Suite index |
| `nexusflow/modules/10-operations-portability/tests/sizing-worksheet.md` | Unresolved targets |
| `nexusflow/tests/operations_portability/test_suite_matrix.py` | A01–A05 matrix + worksheet gate |
| Existing `test_{contracts,fake_port,backend,diagnostics,adapters}.py` | Scenario suites |

## Verification

```sh
uv run pytest -q nexusflow/tests/operations_portability/
```

Observed: **35 passed**.

## Non-claims

- Does not close F10-T06 verification.md (F10-T05 disposable integration is separate evidence).
- Does not supply production sizing numbers (explicitly unresolved).
- Does not run load generators or cloud providers.
