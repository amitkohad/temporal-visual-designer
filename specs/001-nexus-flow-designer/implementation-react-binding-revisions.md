# Implementation evidence: React BindingRevision Admin (Promote + ProdSupport)

## Scope delivered

- **F09-T03 / F09-T05b (partial):** BindingRevision client (`binding-api.ts`) and Promote list/select/optional put against existing signed binding APIs. Activate optionally passes `binding_revision_id` when the pin field is non-empty; empty keeps legacy activate fingerprints.
- **F09-T03 / F09-T05b (partial, ProdSupport):** Same BindingRevision list/select/optional put + optional activate pin on the Prod support surface (`ProdSupport.tsx`), reusing `binding-api` / `release-api` without a shared component extract.
- **release-api:** Optional `bindingRevisionId` on activate request/response parse; omit-by-default.
- Critical-path vitest for client privacy, release pin body, Promote list/put/pin + forbidden-list path, and ProdSupport list/put/pin + forbidden-list path.

Parents F09-T03 / F09-T05b / NF-T013b remain open. Temporal start-plan pin, secure transfer, production providers, and full F09-A browser acceptance remain open.

## Paths

| Path | Role |
|---|---|
| `web/src/binding-api.ts` | Signed metadata-only put/get/list |
| `web/src/binding-api.test.ts` | Client acceptance |
| `web/src/release-api.ts` | Optional activate pin |
| `web/src/release-api.test.ts` | Omit-vs-pin body |
| `web/src/Promote.tsx` | List/select/put + optional activate pin |
| `web/tests/Promote.test.tsx` | Promote acceptance |
| `web/src/ProdSupport.tsx` | Prod list/select/put + optional activate pin |
| `web/tests/ProdSupport.test.tsx` | ProdSupport acceptance |
| `web/src/prod-support.css` | Binding status styling |

## Verification

```sh
cd web && npm test -- --run src/binding-api.test.ts src/release-api.test.ts tests/Promote.test.tsx tests/ProdSupport.test.tsx
cd web && npm run build
```

## Non-claims

- No forced pin when `bindings.db` is wired; omit remains valid.
- No Temporal `ReleaseBinding` / start-plan journal field.
- No secure transfer, live providers, or F09-A browser acceptance.
- Mocked vitest is not production-provider acceptance.
