# F10 operations/portability — verification record

**Status:** Functional scenarios pass (fake-port + disposable Temporal).  
**Production gate:** Pending approved SC-06 sizing targets (explicitly unresolved).  
**Task:** F10-T06.  
**Python package:** `nexusflow/modules/operations_portability/` (import name). This file
lives at the historical feature path named by F10-T06
(`nexusflow/modules/10-operations-portability/integration/`).

Consolidates F10-T01–T05 acceptance (#157–#162). Zero deployment / infrastructure
modifications accompany this record.

## Explicit non-claims

- No Azure / cloud Temporal / production provider adapters.
- No invented capacity, availability, RTO, or RPO commitments.
- No load-generator campaign or production cluster measurement.
- No accessibility certification for operator surfaces (NF-T017 remainder).
- Production gate for SC-06 / NF-T017 stays **open** until approved targets exist.

## Functional scenarios (F10-A01–A05)

| Scenario | Status | Conditions |
| --- | --- | --- |
| F10-A01 trusted routing / override reject | Pass | Fake placement + disposable resolve |
| F10-A02 independent admission budgets | Pass | Per-scope fake budgets; peer org admits |
| F10-A03 drain/restart preserves pins | Pass | Fake lifecycle + disposable worker restart |
| F10-A04 fake adapters / redacted diagnostics | Pass | No Azure SDK; `MemoryDiagnostics` |
| F10-A05 no silent cluster migration | Pass | Resume keeps pin; `incompatible_dependency` |

Evidence index: [sizing-worksheet.md](../tests/sizing-worksheet.md),
[implementation-operations-integration.md](../../../../specs/001-nexus-flow-designer/implementation-operations-integration.md).

## Recovery observations

Recorded under **fake-port + disposable Temporal** only (not production recovery SLOs):

| Observation | Result | Evidence |
| --- | --- | --- |
| Drain rejects new admits | `rejected_draining` while unfinished pins remain | `test_fake_port`, `test_integration_*` |
| Restart restores unfinished pin | `resume` returns original `PinnedWork` / placement | same + readiness `test_drain_recovery` |
| Disposable worker restart | Smoke workflow succeeds again on trusted queue after drain/restart | `test_integration_disposable` |
| Placement change mid-flight | Resume keeps original generation/queue; diagnose → `incompatible_dependency` | A05 suites |
| Finish releases budget | Peer admit succeeds after finish (backend suite) | `test_backend` |

No forced-cancel deadline, RTO, or RPO numbers are asserted.

## Capacity observations

Boundary: single-process fakes and one local disposable Temporal CLI process.
Observations are **qualitative**, not production throughput claims:

| Observation | Result | Conditions |
| --- | --- | --- |
| Per-scope concurrency budget | Exhaustion returns `rejected_budget`; peer scope unaffected | `max_concurrent=1` fixtures |
| Cross-org / cross-env isolation | Independent placements and budgets | In-memory tables |
| Disposable Temporal smoke | Placement queue executes trivial workflow end-to-end | Temporal CLI 1.10.x local |
| Sustained / peak starts/sec | **Unresolved** | No load campaign |
| Max concurrent / quotas / noisy-neighbor SLOs | **Unresolved** | See unresolved list |

## Unresolved production targets

Carried forward from the sizing worksheet (do **not** invent values):

- [ ] Sustained and peak start throughput per organization/environment
- [ ] Maximum concurrent in-flight executions per scope
- [ ] Waiting-task and artifact-storage quota ceilings
- [ ] Multi-tenant noisy-neighbor isolation SLOs under shared worker pools
- [ ] Control-plane vs worker data-plane availability objectives
- [ ] RTO / RPO for control metadata, artifacts, task state, Temporal namespaces
- [ ] Drain deadline and forced-cancel policy under incomplete worker pools
- [ ] Production telemetry backend cardinality / retention budgets
- [ ] Accessibility certification for operator surfaces (tracked under NF-T017)

## Applicable commands and lint

```sh
# Functional suites (default excludes integration marker)
uv run pytest -q nexusflow/tests/operations_portability/

# Disposable Temporal (requires NEXUSFLOW_TEMPORAL_CLI or temporal on PATH)
uv run pytest -q -m integration nexusflow/tests/operations_portability/test_integration_disposable.py

# Applicable lint for operations_portability
uv run ruff check nexusflow/modules/operations_portability/ nexusflow/tests/operations_portability/
uv run ruff format --check nexusflow/modules/operations_portability/ nexusflow/tests/operations_portability/
uv run mypy nexusflow/modules/operations_portability/
```

Observed for this record (2026-12-12 Asia/Calcutta):

- pytest default: **40 passed, 1 deselected**
- pytest `-m integration` disposable: **1 passed**
- ruff check / format --check: **pass**
- mypy: **pass** (after typed `AssembledOperations.service`)

## Deployment modifications

**None.** This verification does not change IaC, cluster config, Temporal Cloud,
Azure resources, or any deployment plan. Infrastructure provisioning remains
outside F10 acceptance.

## Production gate

Functional F10-A01–A05 are satisfied under fake-port + disposable Temporal.
The **production gate remains pending** until the unresolved sizing targets above
are supplied by product/ops and re-measured under approved environments
(NF-T017 / SC-06). Closing the gate requires updating this file and the sizing
worksheet with those approved numbers—not inventing them here.
