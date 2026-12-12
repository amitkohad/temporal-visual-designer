# Implementation evidence: React Promote secure package transfer

## Scope delivered

- **F09-T03 / F09-T05b / NF-T013b (partial):** Secure package-transfer client (`transfer-api.ts`) against source-environment signed `POST/GET /package-transfers`.
- **Promote surface:** Start a transfer after export/validate (digest + source revision), show staged receipt and refresh target staged import; copy states transfer never activates.
- Critical-path vitest for client privacy / non-activating receipt parse and Promote transfer → staged receipt (no activation).

Parents F09-T03 / F09-T05b / NF-T013b remain open. ProdSupport transfer UI, production providers, Temporal start-plan pin, and full F09-A browser acceptance remain open.

## Paths

| Path | Role |
|---|---|
| `web/src/transfer-api.ts` | Source-env transfer client |
| `web/src/transfer-api.test.ts` | Client acceptance |
| `web/src/Promote.tsx` | Secure transfer panel + receipt |
| `web/tests/Promote.test.tsx` | Promote transfer acceptance |

## Verification

```sh
cd web && npm test -- --run src/transfer-api.test.ts tests/Promote.test.tsx
cd web && npm run build
```

## Non-claims

- No ProdSupport transfer UI (unless shared client reuse later).
- No production transfer providers or live multi-env Entra grants.
- No Temporal start-plan BindingRevision pin.
- No F09-A browser acceptance; mocked vitest is not production-provider acceptance.
- Transfer never materializes or activates; materialize/activate remain explicit Promote steps.
