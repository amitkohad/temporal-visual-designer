# Readiness measured results (NF-T017a)

Date: 2026-11-17. Boundary: fake-port operations under
`nexusflow/modules/operations_portability/` plus critical-path tests in this
directory. No production cluster, Azure provider or load generator was used.

## Measurements recorded this slice

| Observation | Result | Conditions |
|---|---|---|
| Cross-org resume of foreign work_id | `not_found` (denied) | In-memory fake scopes `acme/dev` vs `globex/dev` |
| Cross-env placement within one org | independent namespace/queue; foreign pin `not_found` | `acme/dev` vs `acme/uat` |
| Drain rejects new admissions | `rejected_draining` while accepted IDs retained | Single-process fake admission table |
| Restart restores pinned work IDs | pins + in-flight rebuilt; phase returns `accepting` | Same process; no Temporal server |
| Placement replacement vs pinned run | resume keeps original pin; `diagnose_migration` → `incompatible_dependency` | Generation bump + queue rename |

## Unresolved sizing / recovery targets (SC-06)

Do **not** invent numbers. The following remain **unresolved** pending approved
product/ops targets before production readiness acceptance:

- Sustained and peak start throughput per organization/environment
- Maximum concurrent in-flight executions / waiting tasks / artifact storage quotas
- Multi-tenant noisy-neighbor isolation SLOs under shared worker pools
- Availability objective for control plane vs worker data plane
- RTO and RPO for control metadata, artifacts, task state and Temporal namespaces
- Drain deadline / forced-cancel policy under incomplete worker pools
- Accessibility certification evidence for operator surfaces (out of this fake-port slice)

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

Unresolved for accessibility certification (still blocks parent **NF-T017** / UX gates):

- Full WCAG 2.2 AA audit including canvas `target-size` without exclusions
- Keyboard path completeness across all Admin/Promote/Prod states
- Screen-reader / assistive-technology verification
- Representative-user usability review (UX-T005 / NF-T019)

Production gate for parent **NF-T017** / **SC-06** stays open until capacity/recovery targets
are supplied and re-measured against disposable or approved environments, and accessibility
certification (beyond this smoke) is complete.
