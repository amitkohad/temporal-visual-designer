# Implementation evidence: NF-T017d readiness local subset

## Scope delivered

- **NF-T017d (partial under parent NF-T017):** Smallest honest readiness increment
  after prior UX smoke and F10 disposable Temporal work.
- Disposable Temporal recovery observation under `nexusflow/tests/readiness/`
  (`test_disposable_recovery.py`, `@pytest.mark.integration`).
- Accessibility **remaining inventory** recorded in `measured-results.md`
  (not certification).
- Always-on gate `test_measured_results_inventory.py` for required sections.
- Explicit non-claims: no production certification, no WCAG AT pass, no live Entra,
  no invented capacity SLOs, no deployment modifications.

## Paths

| Path | Role |
|---|---|
| `nexusflow/tests/readiness/test_disposable_recovery.py` | Disposable drain/restart + worker |
| `nexusflow/tests/readiness/test_measured_results_inventory.py` | measured-results section gate |
| `nexusflow/tests/readiness/measured-results.md` | Observations + a11y inventory |

## Verification

```sh
uv run pytest -q nexusflow/tests/readiness/
uv run pytest -q -m integration nexusflow/tests/readiness/test_disposable_recovery.py
```

Observed: **5 passed, 1 deselected** (default); disposable recovery **1 passed**
(Temporal CLI local).

## Explicitly not claimed

- Full NF-T017 / SC-06 production close
- Capacity load campaign or agreed numeric throughput/RTO/RPO
- WCAG 2.2 AA / AT certification
- Live Entra or production providers

Parent **NF-T017** remains open. Nested **NF-T017d** is checked for this local
subset only.
