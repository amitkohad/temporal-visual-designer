"""Immutable HTTP connection metadata and private definition ports."""

import ipaddress
import re
from dataclasses import dataclass
from typing import Annotated, Literal, Protocol, runtime_checkable
from urllib.parse import urlsplit

from pydantic import (
    AfterValidator,
    BeforeValidator,
    Field,
    field_validator,
    model_serializer,
    model_validator,
)

from nexusflow.contracts.models import Contract, Digest, Identifier, Scope

HTTPAuthKind = Literal["none", "auth_header", "oauth"]
HTTPConnectorVersion = Literal["1.0.0", "1.1.0"]


def _https_origin(value: str) -> str:
    """Canonical ASCII DNS origin only; this performs no DNS or egress check."""
    if any(ord(char) <= 32 or ord(char) >= 127 for char in value) or "\\" in value:
        raise ValueError("Invalid HTTPS origin")
    parsed = urlsplit(value)
    host = parsed.hostname
    if (
        parsed.scheme != "https"
        or not host
        or parsed.username is not None
        or parsed.password is not None
        or parsed.path not in ("", "/")
        or parsed.query
        or parsed.fragment
        or "?" in value
        or "#" in value
        or host.endswith(".")
        or "." not in host
        or len(host) > 253
    ):
        raise ValueError("Invalid HTTPS origin")
    try:
        ipaddress.ip_address(host)
    except ValueError:
        pass
    else:
        raise ValueError("DNS origin required")
    if not any(char.isalpha() for char in host) or any(
        re.fullmatch(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?", label) is None
        for label in host.split(".")
    ):
        raise ValueError("Invalid DNS origin")
    port = parsed.port
    if parsed.netloc.endswith(":") or (port is not None and not 1 <= port <= 65535):
        raise ValueError("Invalid origin port")
    return "https://" + host + (f":{port}" if port not in (None, 443) else "")


def https_origin(value: str) -> str:
    try:
        return _https_origin(value)
    except ValueError:
        raise ValueError("Invalid HTTPS origin") from None


HTTPSOrigin = Annotated[str, Field(min_length=8, max_length=2048), AfterValidator(https_origin)]


def _https_token_url(value: str) -> str:
    """HTTPS URL with DNS host and optional path; no credentials or fragment."""
    if any(ord(char) <= 32 or ord(char) >= 127 for char in value) or "\\" in value:
        raise ValueError("Invalid OAuth token URL")
    parsed = urlsplit(value)
    host = parsed.hostname
    if (
        parsed.scheme != "https"
        or not host
        or parsed.username is not None
        or parsed.password is not None
        or parsed.fragment
        or "#" in value
        or host.endswith(".")
        or "." not in host
        or len(host) > 253
        or not parsed.path.startswith("/")
        or len(value) > 2048
    ):
        raise ValueError("Invalid OAuth token URL")
    try:
        ipaddress.ip_address(host)
    except ValueError:
        pass
    else:
        raise ValueError("DNS host required")
    if not any(char.isalpha() for char in host) or any(
        re.fullmatch(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?", label) is None
        for label in host.split(".")
    ):
        raise ValueError("Invalid OAuth token URL")
    port = parsed.port
    if parsed.netloc.endswith(":") or (port is not None and not 1 <= port <= 65535):
        raise ValueError("Invalid OAuth token URL")
    origin = "https://" + host + (f":{port}" if port not in (None, 443) else "")
    return origin + parsed.path + (f"?{parsed.query}" if parsed.query else "")


def https_token_url(value: str) -> str:
    try:
        return _https_token_url(value)
    except ValueError:
        raise ValueError("Invalid OAuth token URL") from None


HTTPSTokenURL = Annotated[
    str, Field(min_length=8, max_length=2048), AfterValidator(https_token_url)
]


class HTTPConnectionWrite(Contract):
    connector_type: Literal["http"] = "http"
    connector_version: HTTPConnectorVersion = "1.0.0"
    base_origin: HTTPSOrigin
    allowed_origins: Annotated[
        tuple[HTTPSOrigin, ...],
        BeforeValidator(lambda value: tuple(value) if isinstance(value, list) else value),
        Field(min_length=1, max_length=50),
    ]
    secret_reference: Identifier | None = None
    auth_kind: HTTPAuthKind | None = None
    auth_header_name: Annotated[str, Field(min_length=1, max_length=64)] | None = None
    oauth_token_url: HTTPSTokenURL | None = None
    oauth_client_id: Identifier | None = None
    oauth_scopes: (
        Annotated[
            tuple[Annotated[str, Field(min_length=1, max_length=128)], ...],
            BeforeValidator(lambda value: tuple(value) if isinstance(value, list) else value),
            Field(max_length=16),
        ]
        | None
    ) = None

    @field_validator("allowed_origins")
    @classmethod
    def canonical_origins(cls, value: tuple[str, ...]) -> tuple[str, ...]:
        if len(value) != len(set(value)):
            raise ValueError("Duplicate origin")
        return tuple(sorted(value))

    @field_validator("auth_header_name")
    @classmethod
    def authorization_header_only(cls, value: str | None) -> str | None:
        if value is None:
            return value
        if value != "Authorization":
            raise ValueError("Only Authorization header name is supported")
        return value

    @field_validator("oauth_scopes")
    @classmethod
    def unique_scopes(cls, value: tuple[str, ...] | None) -> tuple[str, ...] | None:
        if value is None:
            return value
        if len(value) != len(set(value)):
            raise ValueError("Duplicate OAuth scope")
        if any(
            any(ord(char) < 32 or ord(char) == 127 for char in scope) or " " in scope
            for scope in value
        ):
            raise ValueError("Invalid OAuth scope")
        return tuple(sorted(value))

    @model_validator(mode="after")
    def allowed_base(self) -> "HTTPConnectionWrite":
        if self.base_origin not in self.allowed_origins:
            raise ValueError("Base origin must be allowed")
        if self.connector_version == "1.0.0":
            if any(
                value is not None
                for value in (
                    self.auth_kind,
                    self.auth_header_name,
                    self.oauth_token_url,
                    self.oauth_client_id,
                    self.oauth_scopes,
                )
            ):
                raise ValueError("Auth kind fields require connector version 1.1.0")
            return self
        kind = self.auth_kind
        if kind is None:
            raise ValueError("Auth kind required for connector version 1.1.0")
        if kind == "none":
            if self.secret_reference is not None or any(
                value is not None
                for value in (
                    self.auth_header_name,
                    self.oauth_token_url,
                    self.oauth_client_id,
                    self.oauth_scopes,
                )
            ):
                raise ValueError("Credential-free connections cannot carry secrets or OAuth fields")
            return self
        if self.secret_reference is None:
            raise ValueError("Secret reference required for authenticated connections")
        if kind == "auth_header":
            if any(
                value is not None
                for value in (self.oauth_token_url, self.oauth_client_id, self.oauth_scopes)
            ):
                raise ValueError("Auth-header connections cannot carry OAuth fields")
            return self
        if self.oauth_token_url is None or self.oauth_client_id is None:
            raise ValueError("OAuth connections require token URL and client ID")
        if self.auth_header_name is not None:
            raise ValueError("OAuth connections cannot set auth header name")
        return self

    @model_serializer(mode="wrap")
    def serialize_versioned(self, handler: object) -> dict[str, object]:
        data = handler(self)  # type: ignore[operator]
        if not isinstance(data, dict):
            raise TypeError("HTTP connection serialization failed")
        if self.connector_version == "1.0.0":
            return {
                "allowed_origins": data["allowed_origins"],
                "base_origin": data["base_origin"],
                "connector_type": data["connector_type"],
                "connector_version": data["connector_version"],
                "secret_reference": data["secret_reference"],
            }
        return data


class ConnectionMetadata(Contract):
    scope: Scope
    connection_id: Identifier
    connection_revision: Identifier
    revision: Annotated[int, Field(ge=1, lt=2**63)]
    connector_type: Literal["http"] = "http"
    connector_version: HTTPConnectorVersion = "1.0.0"
    definition_digest: Digest
    has_secret_reference: bool
    actor_id: Identifier
    created_at: Annotated[str, Field(min_length=1, max_length=64)]
    auth_kind: HTTPAuthKind | None = None

    @model_serializer(mode="wrap")
    def serialize_compat(self, handler: object) -> dict[str, object]:
        data = handler(self)  # type: ignore[operator]
        if not isinstance(data, dict):
            raise TypeError("Connection metadata serialization failed")
        if data.get("auth_kind") is None:
            data.pop("auth_kind", None)
        return data


class ConnectionPage(Contract):
    items: Annotated[tuple[ConnectionMetadata, ...], Field(max_length=50)]
    next_before_revision: int | None


@dataclass(frozen=True)
class ConnectionRecord:
    metadata: ConnectionMetadata
    definition_json: str


class ConnectionError(Exception):
    def __init__(self, code: str, message: str) -> None:
        self.code = code
        super().__init__(message)


@runtime_checkable
class ConnectionRepository(Protocol):
    def put(
        self,
        scope: Scope,
        connection_id: str,
        connection_revision: str,
        request: HTTPConnectionWrite,
        actor_id: str,
    ) -> ConnectionMetadata: ...
    def get(
        self, scope: Scope, connection_id: str, connection_revision: str
    ) -> ConnectionRecord: ...
    def metadata(
        self, scope: Scope, connection_id: str, connection_revision: str
    ) -> ConnectionMetadata: ...
    def list(
        self, scope: Scope, connection_id: str, limit: int = 25, before_revision: int | None = None
    ) -> ConnectionPage: ...
