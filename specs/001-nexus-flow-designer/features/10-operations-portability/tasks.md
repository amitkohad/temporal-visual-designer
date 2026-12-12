# Feature 10 tasks

Program gate: NF-T003 and later implementation authorization are required before any task below. Shared contracts take precedence; freeze feature-local contracts before parallel lanes. Integration depends on actual providers as listed in the program plan.

`[P]` tasks own disjoint subtrees after contract freeze. All tasks are future implementation.

- [x] F10-T01 Freeze `nexusflow/modules/10-operations-portability/contracts/` against `specs/001-nexus-flow-designer/contracts.md`; prerequisites: runtime/identity/release review; acceptance: F10-A01–A05 mapped, no provisioning APIs ([evidence](../../implementation-operations-contract-freeze.md)).
  - [x] **F10-T01a** Freeze PlacementResolver / AdmissionPolicy / ReadinessReport / DrainStatus (+ related errors) under `nexusflow/modules/operations_portability/` (ADR 0072); map F10-A01–A05; no provisioning APIs ([evidence](../../implementation-operations-portability.md)).
  - [x] **F10-T01b** Ownership-path `contracts/` packaging + JSON fixtures for F10-A01–A05, recovery-responsibility freeze, runtime-checkable Protocol asserts ([evidence](../../implementation-operations-contract-freeze.md)). Backend/adapters/integration parents F10-T02–T06 remain open.
- [x] F10-T02 [P] Build routing, admission, lifecycle, diagnostics in `nexusflow/modules/10-operations-portability/backend/`; prerequisites: F10-T01; acceptance: F10-A01/A02/A03/A05 with fakes ([evidence](../../implementation-operations-backend.md)).
  - [x] F10-T02-diagnostics Optional synthetic diagnostics emit on admit/reject/drain/restart/readiness/placement via `DiagnosticsPort` ([evidence](../../implementation-operations-diagnostics.md), [ADR 0084](../../../../docs/decisions/0084-operations-diagnostics-telemetry.md)).
  - [x] F10-T02-routing-admission-lifecycle Fake-port backend ownership packaging + `operations_portability.backend` re-export; A01/A02/A03/A05 suite including finish/budget release, env isolation, drain→drained, incompatible migration ([evidence](../../implementation-operations-backend.md)). Production gateways and disposable Temporal remain open (F10-T05).
- [x] F10-T03 [P] Build provider conformance bindings in `nexusflow/modules/10-operations-portability/adapters/`; prerequisites: F10-T01 and dependency review; acceptance: F10-A04, no infrastructure files ([evidence](../../implementation-operations-adapters.md)).
  - [x] F10-T03-synthetic-diagnostics `MemoryDiagnostics` synthetic adapter satisfying runtime-checkable `DiagnosticsPort` with redacted events + bounded metric labels (F10-A04 subset; no Azure SDK) ([evidence](../../implementation-operations-diagnostics.md)).
  - [x] F10-T03-fake-provider-bindings `bind_fake_providers` / `FakeProviderBindings` conformance bundle wiring placement, admission, lifecycle, and diagnostics for F10-A04 fixture execution without cloud SDKs or infra files ([evidence](../../implementation-operations-adapters.md)). Production cloud adapters remain open.
- [x] F10-T04 [P] Build suites and sizing worksheet in `nexusflow/modules/10-operations-portability/tests/`; prerequisites: F10-T01; acceptance: F10-A01–A05, unresolved targets explicit ([evidence](../../implementation-operations-suites.md)).
  - [x] F10-T04-synthetic-telemetry Conformance suite for synthetic diagnostics/telemetry (secret refusal, bounded labels, no Azure imports, service emit path) ([evidence](../../implementation-operations-diagnostics.md)).
  - [x] F10-T04-suite-matrix-sizing Ownership-path tests index + sizing worksheet with explicit unresolved SC-06 targets; A01–A05 matrix suite via fake provider bindings ([evidence](../../implementation-operations-suites.md); [sizing-worksheet.md](../../../../nexusflow/modules/10-operations-portability/tests/sizing-worksheet.md)). Disposable Temporal and production measurements remain open (F10-T05/T06).
- [ ] F10-T05 Assemble provider ports in `nexusflow/modules/10-operations-portability/integration/`; prerequisites: F10-T02/F10-T03/F10-T04 and runtime/identity/registry/task providers; acceptance: F10-A01–A05 with disposable runtime.
- [ ] F10-T06 Record recovery, capacity observations, unresolved production targets, and applicable lint in `nexusflow/modules/10-operations-portability/integration/verification.md`; prerequisites: F10-T05; acceptance: functional scenarios pass, production gate pending sizing, zero deployment modifications.

## MVP thin slice pointer

[MVP thin slice](../../tasks.md#mvp-thin-slice-re-scope-current-priority) defers F10 (operations/portability) entirely beyond the verified contract freeze (F10-T01), fake-port backend (F10-T02), synthetic provider adapters (F10-T03), suites/sizing worksheet (F10-T04), and synthetic diagnostics/telemetry increments; no F10 task gates the slice. Parents F10-T05–T06 remain open.
