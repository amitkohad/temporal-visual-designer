# Implementation evidence: F09 local browser (Playwright) acceptance

## Scope delivered

- **F09-T03 / F09-T04b / F09-T05b / NF-T013b (partial):** Chromium Playwright against real `nexusflow-local serve --ui` + local Temporal (`npm run test:e2e:live -- promote-f09`).
- Live stack seeds UAT `business_author` + `organization_administrator` so Promote can transfer, put destination configs / BindingRevisions, materialize, and activate.
- Critical path: Dev→UAT Connect → export welcome active release → **Transfer package** (staged, activation unchanged) → Put configuration → Materialize → Put BindingRevision → Activate with pin.
- Committed video + trace under `web/e2e-live/evidence/promote-f09*`.

## F09-A mapping (local subset only)

| Scenario | Local browser |
| --- | --- |
| F09-A01 | Exercised: secure transfer stages UAT import; activation unchanged until explicit Activate |
| F09-A02 | Not in this suite (API/fake-port) |
| F09-A03 | Not in this suite |
| F09-A04 | Not in this suite (Prod evidence) |
| F09-A05 | Not required for this slice |
| F09-A06 | Not in this suite |

Parents F09-T03 / T04b / T05b / T06 / NF-T013b remain open. Azure/Key Vault/live Entra and full A01–A06 are not claimed. Local subset consolidation lives in [F09-T06 verification.md](../../nexusflow/modules/09-package-promotion/integration/verification.md) (partial; does not close F09-T06).

## Paths

| Path | Role |
|---|---|
| `nexusflow/tests/system/live_stack.py` | Seed UAT author + admin grants before serve |
| `nexusflow/tests/system/helpers.py` | `grant_administrator` |
| `web/e2e-live/support.ts` | `api(..., environmentId)` for UAT assertions |
| `web/e2e-live/promote-f09.spec.ts` | Playwright critical Promote path |
| `web/e2e-live/evidence/promote-f09.webm` | Chromium video |
| `web/e2e-live/evidence/promote-f09-trace.zip` | Playwright trace |

## Verification

```sh
# Temporal CLI 1.9.1+ on PATH (CI: temporalio/setup-temporal@v0 version v1.9.1)
cd web && npm run build && npx playwright install chromium
npm run test:e2e:live -- promote-f09
```

Pass observed: `1 passed` (Chromium, headless, real local Temporal + SQLite).

## Non-claims

- No Azure / Key Vault / live Entra production providers.
- No ProdSupport transfer UI or Prod evidence browser path.
- No F09-T06 parent close — the local verification record consolidates this browser slice with #136–#155 without claiming production/full A01–A06.
- A02–A06 remain open outside this Chromium path.
