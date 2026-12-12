# Readiness measured results (NF-T017)

Date: 2026-12-12 (Asia/Calcutta). Boundary: fake-port operations under
`nexusflow/modules/operations_portability/`, disposable Temporal CLI (local), and
React accessibility **smoke** under `web/`. No production cluster, Azure provider,
load generator, WCAG AT certification, or live Entra was used.

## Measurements recorded (NF-T017a fake-port)

| Observation | Result | Conditions |
|---|---|---|
| Cross-org resume of foreign work_id | `not_found` (denied) | In-memory fake scopes `acme/dev` vs `globex/dev` |
| Cross-env placement within one org | independent namespace/queue; foreign pin `not_found` | `acme/dev` vs `acme/uat` |
| Drain rejects new admissions | `rejected_draining` while accepted IDs retained | Single-process fake admission table |
| Restart restores pinned work IDs | pins + in-flight rebuilt; phase returns `accepting` | Same process; no Temporal server |
| Placement replacement vs pinned run | resume keeps original pin; `diagnose_migration` → `incompatible_dependency` | Generation bump + queue rename |

## Disposable Temporal recovery (NF-T017d; 2026-12-12)

Boundary: local Temporal CLI via `WorkflowEnvironment.start_local` (same harness as
F10-T05). Functional recovery only — **not** a capacity campaign or production RTO.

| Observation | Result | Conditions |
|---|---|---|
| Trusted placement queue smoke | Smoke workflow completes on placed task queue | `test_disposable_recovery.py` |
| Drain rejects new admits while pin held | `rejected_draining`; unfinished work_id retained | Fake admission + disposable env |
| Restart restores pin | `resume` returns original `PinnedWork` | Same disposable env |
| Worker restart after drain/restart | Second smoke succeeds on same trusted queue | Worker stop/start around drain |

Commands:

```sh
uv run pytest -q nexusflow/tests/readiness/
uv run pytest -q -m integration nexusflow/tests/readiness/test_disposable_recovery.py
```

## Unresolved sizing / recovery targets (SC-06)

Do **not** invent numbers. The following remain **unresolved** pending approved
product/ops targets before production readiness acceptance:

- [ ] Sustained and peak start throughput per organization/environment
- [ ] Maximum concurrent in-flight executions / waiting tasks / artifact storage quotas
- [ ] Multi-tenant noisy-neighbor isolation SLOs under shared worker pools
- [ ] Availability objective for control plane vs worker data plane
- [ ] RTO and RPO for control metadata, artifacts, task state and Temporal namespaces
- [ ] Drain deadline / forced-cancel policy under incomplete worker pools
- [ ] Production-provider / live Entra readiness gates
- [ ] Accessibility certification evidence for operator surfaces (see inventory below)

## Accessibility smoke (NF-T017b; 2026-12-12)

Boundary: React operator shells under `web/` plus semantic tokens. No assistive-technology
session, no WCAG certification, no production cluster.

| Observation | Result | Conditions |
|---|---|---|
| Text token contrast on white | All of `--ink`, `--muted`, `--teal`, `--accent`, `--success`, `--danger`, `--focus` ≥ 4.5:1 | Unit proof in `web/tests/token-contrast.test.ts` |
| Text token contrast on `--surface` `#f4f7f8` | Same tokens ≥ 4.5:1 after `--teal`/`--accent` → `#007a86` | Previous `--accent` `#009cab` was ≈ 3.31:1 on white (failed AA normal text) |
| axe-core jsdom smoke | No serious violations on Sample, Tasks, Forms, Debugger, Connections, Admin, Promote, Prod connect shells | `color-contrast` and `link-in-text-block` disabled (jsdom); see `web/tests/accessibility.readiness.test.tsx` |

## Chromium accessibility smoke (NF-T017c; 2026-12-12)

| Observation | Result | Conditions |
|---|---|---|
| Sample workspace Chromium axe (WCAG A/AA tags, color-contrast on) | No serious/critical violations under smoke rules | `web/e2e/accessibility-readiness.spec.ts`; `target-size` disabled |
| Canvas port / edge hit area | Expanded to 24×24 CSS px (visual disc remains compact) | `web/src/canvas.css` |
| Dense canvas `target-size` neighbor/obscured overlap | Still fails axe when rule enabled | Ports must sit on node edges; tracked as open for certification |

## Accessibility remaining inventory (NF-T017d; not certification)

Inventory of gaps **after** NF-T017b/c smoke. Explicit non-claims: **no production
certification**, **no WCAG AT pass**, **no live Entra**.

| Gap | Status | Notes |
|---|---|---|
| Full WCAG 2.2 AA audit (all operator shells) | Open | Smoke covers subset; canvas `target-size` excluded |
| Canvas `target-size` without rule disable | Open | Dense neighbor/obscured overlap remains |
| Keyboard path completeness (Admin/Promote/Prod states) | Partial smoke only | UX-A03 partial under NF-T019b; not certification |
| Screen-reader / AT verification | Open | No VoiceOver/NVDA/JAWS sessions recorded |
| Representative-user usability review | Open | UX-T005 / NF-T019 |
| Color-contrast in jsdom axe | N/A in jsdom | Covered in Chromium smoke + token unit proof |
| Production / Entra-authenticated surfaces | Open | Local-demo / mock identity only |

## Production gate

Parent **NF-T017** / **SC-06** stays open until:

1. Approved capacity/recovery numeric targets are supplied and re-measured, and
2. Accessibility **certification** (beyond smoke + this inventory) is complete.

This local subset does not modify deployments or claim production readiness.
