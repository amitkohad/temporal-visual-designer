# F10 backend ownership path

Historical feature ownership directory named by **F10-T02**. Authoritative Python
implementation lives in `nexusflow.modules.operations_portability` (and the
`backend` subpackage re-export).

| Concern | Implementation |
| --- | --- |
| Routing / placement | `operations_portability.placement.FakePlacementResolver` |
| Admission budgets | `operations_portability.admission.FakeAdmissionPolicy` |
| Drain / restart lifecycle | `operations_portability.lifecycle.FakeLifecycle` |
| Composition API | `operations_portability.service.OperationsPortabilityService` |
| Public backend re-export | `operations_portability.backend` |
| Optional diagnostics emit | `operations_portability.diagnostics.MemoryDiagnostics` (F10-T02-diagnostics) |

## Acceptance (fakes)

| Scenario | Covered by |
| --- | --- |
| F10-A01 | Reject caller placement overrides; resolve trusted target only |
| F10-A02 | Independent per-scope budgets; explicit `rejected_budget` |
| F10-A03 | Drain/restart restores pinned accepted work; finish frees slots |
| F10-A05 | Placement change for new work; pinned runs diagnose `incompatible_dependency` |

Suite: `nexusflow/tests/operations_portability/test_backend.py` (+ earlier
`test_fake_port.py`). No infrastructure provisioning.
