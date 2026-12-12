# F10 tests ownership path

Historical feature ownership directory named by **F10-T04**. Executable pytest
modules live under `nexusflow/tests/operations_portability/` (and related
readiness smoke under `nexusflow/tests/readiness/`).

| Suite | Path | Scenarios |
| --- | --- | --- |
| Contract freeze / fixtures | `nexusflow/tests/operations_portability/test_contracts.py` | F10-A01–A05 mapping |
| Fake-port critical path | `nexusflow/tests/operations_portability/test_fake_port.py` | A01/A02/A03/A05 |
| Backend acceptance | `nexusflow/tests/operations_portability/test_backend.py` | A01/A02/A03/A05 |
| Diagnostics / telemetry | `nexusflow/tests/operations_portability/test_diagnostics.py` | A04 |
| Provider adapters | `nexusflow/tests/operations_portability/test_adapters.py` | A04 |
| Suite matrix + worksheet gate | `nexusflow/tests/operations_portability/test_suite_matrix.py` | A01–A05 index |
| Integration assembly (always-on) | `nexusflow/tests/operations_portability/test_integration_assembly.py` | A01–A05 + stubs |
| Disposable Temporal (`-m integration`) | `nexusflow/tests/operations_portability/test_integration_disposable.py` | A01–A05 + worker restart |
| Verification record gate | `nexusflow/tests/operations_portability/test_verification_record.py` | F10-T06 sections |
| Tenant isolation smoke | `nexusflow/tests/readiness/test_tenant_isolation.py` | A01/A02 adjacent |
| Drain recovery smoke | `nexusflow/tests/readiness/test_drain_recovery.py` | A03 adjacent |

Sizing / unresolved production targets:
[`sizing-worksheet.md`](sizing-worksheet.md).

No infrastructure provisioning or invented capacity SLOs.
