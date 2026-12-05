# HTTP auth header / OAuth connections + Activity palette (TVD-21)

Status: implemented and verified against **fake ports / local SQLite / Vitest +
jsdom** (and Playwright fake-HTTP where exercised). This is **not** production
Entra, Key Vault, public OAuth token-exchange, or browser F08-A01–A05 acceptance.

## Contract choice

[ADR 0074](../../docs/decisions/0074-http-auth-connection-kinds.md) freezes
connector version **1.1.0** `auth_kind` values `none` | `auth_header` | `oauth`
while keeping **1.0.0** digests byte-identical (auth fields omitted from
serialization). Public metadata may expose `auth_kind` + `has_secret_reference`;
origins, secret labels, token URLs, client IDs, and scopes stay private.

| Mode | Behavior |
| --- | --- |
| Mock (Dev / graph.v1) | Fixture digest only; secrets not resolved; no live egress |
| Live | Opt-in `enable-live-http` + local secret map (Bearer/Basic); OAuth kind uses a pre-stored access-token label — **no Entra call** |

Activity outputs remain status-only (`operation_id`, `status_code`,
`execution_mode`).

## What shipped

| Surface | Change |
| --- | --- |
| Contracts / ADR | `docs/decisions/0074-http-auth-connection-kinds.md`, `docs/http-auth-connections.md` |
| Definition + metadata | `nexusflow/modules/connectors/types.py`, repository/service wiring |
| Secrets | Basic scheme beside Bearer; `put-secret --basic-token` |
| Connections UI | Auth-aware 1.1.0 form (auth_kind, OAuth metadata fields, opaque labels) |
| Activity palette | HTTP first-class searchable entry (`web/src/activity-palette.ts`) + configure form copy (mock-first, not Entra) |

## Verification

```sh
uv run pytest -q nexusflow/tests/connectors/test_http_auth_kinds.py \
  nexusflow/tests/connectors/test_secret_types.py \
  nexusflow/tests/connectors/test_definitions.py \
  nexusflow/tests/connectors/test_repository.py \
  nexusflow/tests/api/test_connections.py
cd web && npx vitest run src/activity-palette.test.ts src/connection-api.test.ts \
  tests/ProjectsGraph.test.tsx tests/Connections.test.tsx
```

## Not verified / remaining

- Live client-credentials exchange against `oauth_token_url`
- Production Entra / Key Vault
- Custom Authorization header names beyond `Authorization`
- Sibling blob/SQL/JSON/calendar connectors
- Full F08-A01–A05 browser/production acceptance
