# F10 sizing worksheet (F10-T04)

Date: 2026-12-12 (Asia/Calcutta). Boundary: **fake-port / synthetic adapters only**.
No production cluster, Azure provider, load generator, or disposable Temporal
campaign was run for this worksheet.

FR07 / SC-06: record conditions and **unresolved** targets. Do **not** invent
throughput, tenant, availability, RTO, or RPO commitments.

## Functional suite status (fake-port)

| Scenario | Fake-port status | Evidence suites |
| --- | --- | --- |
| F10-A01 trusted routing / override reject | Pass (synthetic) | `test_contracts`, `test_fake_port`, `test_backend`, `test_suite_matrix` |
| F10-A02 independent admission budgets | Pass (synthetic) | `test_fake_port`, `test_backend`, `test_suite_matrix` |
| F10-A03 drain/restart preserves pins | Pass (synthetic) | `test_fake_port`, `test_backend`, readiness `test_drain_recovery` |
| F10-A04 fake adapters / no Azure / redacted diagnostics | Pass (synthetic) | `test_diagnostics`, `test_adapters`, `test_suite_matrix` |
| F10-A05 no silent cluster migration | Pass (synthetic) | `test_fake_port`, `test_backend`, `test_suite_matrix` |

Command used for this record:

```sh
uv run pytest -q nexusflow/tests/operations_portability/
```

## Observations under fake-port conditions

| Observation | Result | Conditions |
| --- | --- | --- |
| Cross-org / cross-env isolation | Independent budgets and placements | In-memory `FakeProviderBindings` |
| Override of namespace/queue/pool | `forbidden` | Single-process fake placement table |
| Budget exhaustion | `rejected_budget`; peer scope still admits | Per-scope counters |
| Drain / restart | Pins restored or finished→drained then accepting | No Temporal server |
| Placement generation/queue/namespace change | Resume keeps original pin; `incompatible_dependency` | Fake lifecycle diagnose |
| Diagnostics correlation | Events carry work/release; metrics omit run IDs | `MemoryDiagnostics` |

## Unresolved production targets (explicit)

The following remain **unresolved** until product/ops supply approved numbers.
This worksheet deliberately leaves them blank of invented SLOs:

- [ ] Sustained and peak start throughput per organization/environment
- [ ] Maximum concurrent in-flight executions per scope
- [ ] Waiting-task and artifact-storage quota ceilings
- [ ] Multi-tenant noisy-neighbor isolation SLOs under shared worker pools
- [ ] Control-plane vs worker data-plane availability objectives
- [ ] RTO / RPO for control metadata, artifacts, task state, Temporal namespaces
- [ ] Drain deadline and forced-cancel policy under incomplete worker pools
- [ ] Production telemetry backend cardinality / retention budgets
- [ ] Disposable-Temporal restart breadth beyond fake-port (F10-T05)
- [ ] Accessibility certification for operator surfaces (tracked under NF-T017)

Production gate for F10-T06 / NF-T017 / SC-06 stays open until these targets are
supplied and re-measured against disposable or approved environments.
