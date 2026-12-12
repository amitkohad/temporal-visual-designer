# Implementation evidence: React BindingRevision Admin on Promote

## Scope delivered

- **F09-T03 / F09-T05b (partial):** BindingRevision client (`binding-api.ts`) and Promote list/select/optional put against existing signed binding APIs. Activate optionally passes `binding_revision_id` when the pin field is non-empty; empty keeps legacy activate fingerprints.
- **release-api:** Optional `bindingRevisionId` on activate request/response parse; omit-by-default.
- Critical-path vitest for client privacy, release pin body, and Promote list/put/pin + forbidden-list path.

Parents F09-T03 / F09-T05b / NF-T013b remain open. ProdSupport BindingRevision Admin, Temporal start-plan pin, secure transfer, production providers, and full F09-A browser acceptance remain open.

## Paths

| Path | Role |
|---|---|
| `web/src/binding-api.ts` | Signed metadata-only put/get/list |
| `web/src/binding-api.test.ts` | Client acceptance |
| `web/src/release-api.ts` | Optional activate pin |
| `web/src/release-api.test.ts` | Omit-vs-pin body |
| `web/src/Promote.tsx` | List/select/put + optional activate pin |
| `web/tests/Promote.test.tsx` | Promote acceptance |

## Verification

```sh
cd web && npm test -- --run src/binding-api.test.ts src/release-api.test.ts tests/Promote.test.tsx
cd web && npm run build
```

## Non-claims

- No ProdSupport BindingRevision Admin UI.
- No forced pin when `bindings.db` is wired; omit remains valid.
- No Temporal `ReleaseBinding` / start-plan journal field.
- No secure transfer, live providers, or F09-A browser acceptance.
- Mocked vitest is not production-provider acceptance.
