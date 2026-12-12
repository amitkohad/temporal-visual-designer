# F10-A01–A05 contract mapping

Shared boundary: [C10 — Operational boundaries](../../../../specs/001-nexus-flow-designer/contracts.md).
Authoritative types: `nexusflow.modules.operations_portability.types`.

| Scenario | Requirement | Frozen surface | Fixture |
| --- | --- | --- | --- |
| F10-A01 | Trusted scope routing; reject caller overrides | `PlacementResolver.resolve(..., override=)` → `forbidden` | `fixtures/a01-placement-override-reject.json` |
| F10-A02 | Independent per-scope admission budgets | `AdmissionPolicy` + `AdmissionBudget` / `AdmissionDecision` | `fixtures/a02-admission-budgets.json` |
| F10-A03 | Drain/restart preserves accepted durable work | `PinnedWork`, `DrainController`, `RecoveryResponsibility` | `fixtures/a03-recovery-responsibilities.json` |
| F10-A04 | Domain contracts need no Azure SDK; diagnostics correlate without secrets | `DiagnosticsPort`, `TelemetryEvent`, `MetricSample` | `fixtures/a04-diagnostics-redaction.json` |
| F10-A05 | Old runs retain routing or report unsupported migration | `diagnose_migration` → `incompatible_dependency` | `fixtures/a05-incompatible-migration.json` |

## Non-claims

- No namespace/queue/worker provisioning APIs.
- No Azure Monitor / Key Vault / App Insights bindings in this freeze.
- Fake-port backend suites remain under F10-T02/T04; this path freezes contracts + fixtures only.
