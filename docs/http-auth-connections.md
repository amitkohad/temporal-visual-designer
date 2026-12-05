# HTTP auth header and OAuth connection kinds

Dev connections can declare an explicit authentication kind beyond the original
credential-free (and optional Bearer `secret_reference`) HTTP 1.0.0 revisions.
See [ADR 0074](decisions/0074-http-auth-connection-kinds.md).

## Register a 1.1.0 auth-aware revision

```http
PUT /api/v1/organizations/acme/environments/dev/connections/hr-api/revisions/v2
Authorization: Bearer TOKEN
Content-Type: application/json

{
  "connector_type": "http",
  "connector_version": "1.1.0",
  "base_origin": "https://api.example.com",
  "allowed_origins": ["https://api.example.com"],
  "auth_kind": "auth_header",
  "secret_reference": "hr-api-token"
}
```

OAuth-backed metadata (still local-demo Bearer access-token resolution — **not**
production Entra):

```json
{
  "connector_type": "http",
  "connector_version": "1.1.0",
  "base_origin": "https://api.example.com",
  "allowed_origins": ["https://api.example.com"],
  "auth_kind": "oauth",
  "oauth_token_url": "https://login.example.com/oauth2/v2.0/token",
  "oauth_client_id": "hr-client",
  "oauth_scopes": ["api.read"],
  "secret_reference": "hr-oauth-access"
}
```

Public GET/history responses may include `auth_kind` and `has_secret_reference`.
They never return origins, secret labels, token URLs, client IDs, scopes, or
tokens.

## Local-demo secrets and modes

```sh
uv run nexusflow-local enable-mock-fixtures   # mock path (default Dev)
uv run nexusflow-local enable-live-http      # opt-in live only
uv run nexusflow-local put-secret --reference hr-api-token --bearer-token "$TOKEN"
# Basic auth header material (local-demo only):
uv run nexusflow-local put-secret --reference hr-basic --basic-token "$BASIC"
```

Designer Activity palette HTTP steps default to **mock** fixtures. Live mode and
secret resolution stay on the opt-in proof live profile. graph.v1 continues to
require mock fixtures; auth kinds on the connection do not unlock live egress.

## Non-claims

local-demo file secrets and OAuth **metadata** are not Entra, Key Vault, or
public token-exchange acceptance. Status-only activity outputs omit Authorization
and raw response bodies.
