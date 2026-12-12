# Implementation: Live Entra JWKS + Graph smoke (F01-T005c2b1 / F01-T005c2c1)

Date: 2026-12-12. Nested slice of F01-T005c2 / TVD-84.

## Delivered

- Operator helper `uv run nexusflow-entra-graph-smoke` (`nexusflow/apps/entra_graph_smoke.py`)
  for live Microsoft JWKS fetch plus Graph app-only client_credentials, group list,
  optional group members / membership `$ref`, and an honest probe of the production
  `MicrosoftGraphGroupResolver` (`users/{oid}/transitiveMemberOf/...`).
- Recorded/unit coverage for the helper under
  `nexusflow/tests/identity/test_entra_adapters.py` (no live network in default CI).
- Live operator run against tenant `48d2ccb2-9e24-49cc-921b-89962ed5f85f` with app
  `nexusflow-graph-pilot` (`8076a77b-8373-4651-8c6c-7dbe35092f32`) and admin-consented
  application permission `GroupMember.Read.All`. Credentials stayed outside git
  (operator env / store file only).

## Live verification (Microsoft, not mocks)

Ran at 2026-12-12 10:51 IST (Asia/Calcutta) / 05:21 UTC via production adapters:

| Check | Result |
|---|---|
| `MicrosoftJwksSigningKeys` → `…/{tenant}/discovery/v2.0/keys` | Pass (5 signing keys) |
| `ClientCredentialsTokenProvider` → Graph token | Pass (`roles` includes `GroupMember.Read.All`) |
| `GET /v1.0/groups?$top=…` | Pass |
| `GET /v1.0/groups/{id}/members` | Pass (sample group had 1 user member) |
| `GET /v1.0/groups/{id}/members/{userId}/$ref` | Pass (200 when member) |
| Production `MicrosoftGraphGroupResolver` (`transitiveMemberOf`) | Fail closed (Graph HTTP 403 `Authorization_RequestDenied`) |
| SPA / MSAL / `nexusflow-entra-smoke --token` | Not run (SPA/API/author env unset) |
| Live membership revocation | Not run (`GroupMember.Read.All` is read-only) |

Reproduce (operator secrets required; never commit them):

```sh
# export NEXUSFLOW_ENTRA_TENANT_ID / GRAPH_CLIENT_ID / GRAPH_CLIENT_SECRET
uv run nexusflow-entra-graph-smoke
```

Recorded (no Microsoft credentials):

```sh
uv run pytest nexusflow/tests/identity/test_entra_adapters.py -k entra_graph_smoke
```

## Explicit non-claims / remaining under F01-T005c2

- F01-T005c2b2 Live SPA consent / MSAL browser SSO + signed projects smoke
  (`NEXUSFLOW_ENTRA_SPA_CLIENT_ID`, API audience, author OIDs, Hosted Dev org).
- F01-T005c2c2 Production user-centric `transitiveMemberOf` resolver path against this
  tenant with only `GroupMember.Read.All` (403 observed; needs broader Graph
  directory permission and/or a group-centric resolver adaptation).
- F01-T005c2c3 Live revoke membership and confirm deny-after-revoke.
- Hosted Dev Entra organization bootstrap / task assignee allowlist wiring with live
  Graph (assignee group IDs + author OIDs still operator-owned).
- Automatic live-tenant CI without operator credentials.

Do **not** treat recorded/mocked Graph fixtures as this live evidence.
