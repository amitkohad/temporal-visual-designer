# F10 adapters ownership path

Historical feature ownership directory named by **F10-T03**. Authoritative Python
bindings live in `nexusflow.modules.operations_portability.adapters`.

| Binding | Synthetic adapter | Protocol |
| --- | --- | --- |
| Placement | `FakePlacementResolver` | `PlacementResolver` |
| Admission | `FakeAdmissionPolicy` | `AdmissionPolicy` |
| Readiness / drain | `FakeLifecycle` | `ReadinessReporter` / `DrainController` |
| Diagnostics | `MemoryDiagnostics` | `DiagnosticsPort` |
| Bundle | `bind_fake_providers()` → `FakeProviderBindings` | composed service |

## F10-A04

Given fake provider adapters, a fixture executes through `bind_fake_providers`
without Azure/OTel SDK imports; diagnostics correlate work without secret
fixtures. Suite: `nexusflow/tests/operations_portability/test_adapters.py`.

No infrastructure files (Bicep/Terraform/ARM/Helm), Key Vault, or App Insights
exporters belong in this tree.
