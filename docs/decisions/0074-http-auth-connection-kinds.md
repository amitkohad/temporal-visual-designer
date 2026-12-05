# ADR 0074: HTTP auth connection kinds (auth header + OAuth metadata)

Status: accepted for the Dev mock-first / local-demo live-opt-in subset of
feature 08 (TVD-21). This does **not** establish production Entra, Key Vault, or
public OAuth token-exchange acceptance.

## Decision

Extend immutable HTTP connection revisions with an explicit `auth_kind` on
connector version **1.1.0**:

| `auth_kind` | Secret reference | Private metadata | Live credential material |
| --- | --- | --- | --- |
| `none` | must be absent | none | no Authorization |
| `auth_header` | required opaque label | optional `auth_header_name` (Authorization only in this increment) | Bearer or Basic via `SecretResolver` → single Authorization header |
| `oauth` | required opaque label (access-token map entry for local-demo) | `oauth_token_url`, `oauth_client_id`, optional bounded `oauth_scopes` | local-demo resolves a pre-stored Bearer access token; **no Entra / no live token endpoint call in this increment** |

Connector version **1.0.0** remains unchanged: optional `secret_reference` implies
legacy Bearer auth-header semantics without `auth_kind`. Digests and metadata
checksums for existing 1.0.0 rows stay byte-identical (1.1.0 fields are omitted
from serialization when absent / when version is 1.0.0).

Public connection metadata may expose `auth_kind` (and still
`has_secret_reference`) but never origins, secret labels, token URLs, client IDs,
scopes, or credential values. Activity outputs remain status-only
(`operation_id`, `status_code`, `execution_mode`).

## Mock vs live

- **Mock (Dev default / graph.v1):** fixture digest matching only. Auth kind does
  not change mock dispatch; secrets are not resolved; no DNS/socket/live fallback.
- **Live:** remains opt-in (`enable-live-http` + local secret map). Auth-header and
  OAuth kinds require a resolvable secret reference before DNS. Missing secrets
  fail closed as `credentials_required` / `forbidden` without egress.

## Non-claims

- Production Entra / Microsoft identity token exchange
- Azure Key Vault or other production secret providers
- Arbitrary custom Authorization header names beyond Authorization
- Automatic OAuth refresh, redirect flows, or multi-legged OAuth
- Silent mock→live fallback (F08-FR06)

## Remaining scope

Live client-credentials exchange against `oauth_token_url` under controlled TLS,
custom header names, durable live-effect recovery, Staging/Prod palette policy,
and full F08-A01–A05 browser/production acceptance remain open.
