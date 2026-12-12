# MVP slice browser CI and committed evidence (NF-T016d-d)

Status: verified. Dedicated CI job runs `npm run build` then `npm run test:e2e:live`
against real local Temporal. Committed video/trace evidence is under
`web/e2e-live/evidence/`. Dev-mode token and mock connector only; no Entra,
production identity, UX, or accessibility claim.

## Delivered

| Item | Path |
| --- | --- |
| Dedicated workflow | [`.github/workflows/e2e-live.yml`](../../.github/workflows/e2e-live.yml) (`e2e-live` job) |
| Spec / stack | [`web/e2e-live/mvp-slice.spec.ts`](../../web/e2e-live/mvp-slice.spec.ts), [`playwright.live.config.ts`](../../web/playwright.live.config.ts), [`stack.ts`](../../web/e2e-live/stack.ts) |
| Committed evidence | [`web/e2e-live/evidence/`](../../web/e2e-live/evidence/README.md) — per-tab `.webm` videos + `trace.zip` |
| CI artifact upload | `e2e-live-results` from `web/test-results-live/` (always, 14-day retention) |

## Local verification

```sh
# Temporal CLI 1.9.x on PATH (or NEXUSFLOW_TEMPORAL_CLI); uv + Node 24
uv sync --locked
cd web && npm ci && npx playwright install chromium
npm run build && npm run test:e2e:live
```

Observed: **1 passed** (Chromium, ~25s wall including stack bring-up).

## Non-claims / remaining under NF-T016d

- NF-T016d-c (author golden fork/join from the canvas) remains open.
- Parent NF-T016d / NF-T016 stay open until remaining subtasks close.
- Not Entra, production providers, Figma/UX sign-off, or accessibility certification.
