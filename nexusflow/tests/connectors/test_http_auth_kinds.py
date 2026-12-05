"""HTTP 1.1.0 auth_kind / OAuth metadata contracts (ADR 0074); no Entra or network."""

import socket

import pytest
from pydantic import ValidationError

from nexusflow.modules.connectors.types import ConnectionMetadata, HTTPConnectionWrite
from nexusflow.modules.project_versioning.canonical import canonical, digest


def _base(**changes):
    return {
        "connector_type": "http",
        "connector_version": "1.1.0",
        "base_origin": "https://api.example.com",
        "allowed_origins": ["https://api.example.com"],
        **changes,
    }


def test_legacy_1_0_0_dump_omits_auth_fields_and_stays_digest_stable(monkeypatch):
    def forbidden(*_args, **_kwargs):
        raise AssertionError("definition checks must not resolve DNS")

    monkeypatch.setattr(socket, "getaddrinfo", forbidden)
    legacy = HTTPConnectionWrite.model_validate(
        {
            "base_origin": "https://api.example.com",
            "allowed_origins": ["https://api.example.com"],
            "secret_reference": "opaque-ref",
        }
    )
    encoded = canonical(legacy.model_dump(mode="json"))
    assert "auth_kind" not in encoded
    assert "oauth_" not in encoded
    assert digest(legacy.model_dump(mode="json")).startswith("sha256:")
    again = HTTPConnectionWrite.model_validate_json(encoded)
    assert canonical(again.model_dump(mode="json")) == encoded


def test_auth_header_kind_requires_secret_and_forbids_oauth_fields():
    value = HTTPConnectionWrite.model_validate(
        _base(auth_kind="auth_header", secret_reference="hr-token")
    )
    assert value.auth_kind == "auth_header"
    assert value.secret_reference == "hr-token"
    dumped = value.model_dump(mode="json")
    assert dumped["auth_kind"] == "auth_header"
    assert dumped["oauth_token_url"] is None
    with pytest.raises(ValidationError):
        HTTPConnectionWrite.model_validate(_base(auth_kind="auth_header"))
    with pytest.raises(ValidationError):
        HTTPConnectionWrite.model_validate(
            _base(
                auth_kind="auth_header",
                secret_reference="hr-token",
                oauth_client_id="client",
            )
        )


def test_oauth_kind_keeps_token_url_private_in_definition_not_metadata_defaults():
    value = HTTPConnectionWrite.model_validate(
        _base(
            auth_kind="oauth",
            secret_reference="hr-oauth-access",
            oauth_token_url="https://login.example.com/oauth2/v2.0/token",
            oauth_client_id="hr-client",
            oauth_scopes=["api.read", "api.write"],
        )
    )
    assert value.oauth_scopes == ("api.read", "api.write")
    assert value.oauth_token_url.endswith("/oauth2/v2.0/token")
    metadata = ConnectionMetadata.model_validate(
        {
            "scope": {"organization_id": "org", "environment_id": "dev"},
            "connection_id": "hr-api",
            "connection_revision": "v2",
            "revision": 1,
            "connector_version": "1.1.0",
            "definition_digest": digest(value.model_dump(mode="json")),
            "has_secret_reference": True,
            "actor_id": "admin",
            "created_at": "2026-12-05T00:00:00+00:00",
            "auth_kind": "oauth",
        }
    )
    public = canonical(metadata.model_dump(mode="json"))
    assert '"auth_kind":"oauth"' in public
    assert "login.example.com" not in public
    assert "hr-oauth-access" not in public
    assert "hr-client" not in public
    assert "api.read" not in public


def test_none_kind_forbids_secrets_and_1_0_0_rejects_auth_fields():
    value = HTTPConnectionWrite.model_validate(_base(auth_kind="none"))
    assert value.secret_reference is None
    with pytest.raises(ValidationError):
        HTTPConnectionWrite.model_validate(_base(auth_kind="none", secret_reference="nope"))
    with pytest.raises(ValidationError):
        HTTPConnectionWrite.model_validate(
            {
                "connector_version": "1.0.0",
                "base_origin": "https://api.example.com",
                "allowed_origins": ["https://api.example.com"],
                "auth_kind": "none",
            }
        )


@pytest.mark.parametrize(
    "token_url",
    [
        "http://login.example.com/token",
        "https://user:secret@login.example.com/token",
        "https://127.0.0.1/token",
        "https://login.example.com/token#frag",
        "not-a-url",
    ],
)
def test_oauth_token_url_rejects_credentials_and_ip_literals(token_url):
    with pytest.raises(ValidationError):
        HTTPConnectionWrite.model_validate(
            _base(
                auth_kind="oauth",
                secret_reference="ref",
                oauth_token_url=token_url,
                oauth_client_id="client",
            )
        )
