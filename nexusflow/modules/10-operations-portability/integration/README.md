# F10 integration ownership path

Historical feature ownership directory named by **F10-T05**. Authoritative Python
assembly lives in `nexusflow.modules.operations_portability.integration`.

| Piece | Role |
| --- | --- |
| `assemble_operations_integration()` | Fake ops providers + fake identity/registry/task stubs |
| `open_disposable_runtime()` | Temporal `WorkflowEnvironment.start_local` (dev CLI) |
| `placement_worker` / `PlacementSmokeWorkflow` | Worker on trusted placement task queue |

Acceptance suites:

- Always-on assembly: `nexusflow/tests/operations_portability/test_integration_assembly.py`
- Disposable Temporal: `nexusflow/tests/operations_portability/test_integration_disposable.py` (`pytest -m integration`)
- Verification record gate: `nexusflow/tests/operations_portability/test_verification_record.py`

Verification record (F10-T06): [`verification.md`](verification.md).

No Azure/cloud infrastructure files. Production sizing remains unresolved (see
[`../tests/sizing-worksheet.md`](../tests/sizing-worksheet.md) and
[`verification.md`](verification.md)).
