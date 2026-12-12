# ADR 0084: Synthetic operations diagnostics / telemetry ports (F10)

Status: accepted for the F10-T02 / T03 / T04 / NF-T014 synthetic adapter–telemetry
slice. F10-T03 fake provider conformance bindings compose these ports via
`bind_fake_providers`. Parents F10-T04–T06 and NF-T014 remain open for sizing,
disposable Temporal integration, production providers, and full verification.

## Context

ADR 0072 froze placement, admission, readiness and drain contracts and noted that
telemetry correlation stays bounded without emitting metric series. NF-T014 and
F10-A04 require synthetic provider adapters so domain contracts need no Azure SDK
and diagnostics correlate work without secret fixtures.

## Decision

Freeze feature-local diagnostics ports under `nexusflow/modules/operations_portability/`:

- `TelemetryEvent` — redacted event with scope / project / release / work
  correlation; attributes are bounded safe strings (no secret keys/values).
- `MetricSample` — numeric observation with **bounded labels only**
  (`organization_id`, `environment_id`, `project_id`, `release_id`, `name`).
  High-cardinality `work_id` / run IDs belong on events, never as metric labels.
- `DiagnosticsPort` — `emit_event`, `record_metric`, `events`, `metrics` snapshot.
- `MemoryDiagnostics` — in-memory synthetic adapter for fake-port conformance.

`OperationsPortabilityService` may optionally emit admission / drain / readiness
events through an injected `DiagnosticsPort`. No Azure Monitor, App Insights,
OpenTelemetry exporters, or infrastructure manifests ship in this slice.

### Mapping

| Scenario | Behavior |
|---|---|
| F10-A04 | Domain types/protocols import no Azure SDK; `MemoryDiagnostics` satisfies `DiagnosticsPort`; events correlate without secret fixtures; metric labels stay bounded |

## Non-claims

No production telemetry backends, capacity SLOs, RTO/RPO targets, infrastructure
provisioning, or full F10-T05/T06 verification. SC-06 numeric targets remain
unresolved until supplied.
