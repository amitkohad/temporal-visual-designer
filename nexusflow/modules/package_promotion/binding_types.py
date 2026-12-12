"""Frozen BindingRevision and production provider ports (ADR 0080 / F09-T01b).

No persistence or HTTP routes. Secret values must never appear in these models.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Annotated, Literal, Protocol, runtime_checkable

from pydantic import Field, field_validator, model_validator

from nexusflow.contracts.models import Contract, Digest, Identifier, Scope

ConnectorKind = Literal["http", "email", "sql"]


class ConnectionBindingEntry(Contract):
    """Map one package connection declaration to a target-local connection revision."""

    declaration_name: Identifier
    connector_kind: ConnectorKind
    connection_id: Identifier
    connection_revision: Identifier
    secret_reference: Annotated[Identifier | None, Field(default=None, repr=False)] = None

    @field_validator("secret_reference")
    @classmethod
    def reject_blank_secret_reference(cls, value: str | None) -> str | None:
        if value is not None and not value.strip():
            raise ValueError("secret_reference must not be blank")
        return value


class BindingRevisionWrite(Contract):
    """Caller-supplied mapping; never includes secret values."""

    connections: Annotated[tuple[ConnectionBindingEntry, ...], Field(min_length=0, max_length=100)]

    @model_validator(mode="before")
    @classmethod
    def coerce_connection_list(cls, value: object) -> object:
        # JSON bodies arrive as lists; Contract.strict rejects list→tuple without this.
        if isinstance(value, dict) and isinstance(value.get("connections"), list):
            return {**value, "connections": tuple(value["connections"])}
        return value

    @field_validator("connections")
    @classmethod
    def unique_declaration_names(
        cls, value: tuple[ConnectionBindingEntry, ...]
    ) -> tuple[ConnectionBindingEntry, ...]:
        names = [entry.declaration_name for entry in value]
        if len(names) != len(set(names)):
            raise ValueError("connection declaration names must be unique")
        return value


class BindingRevisionMetadata(Contract):
    project_id: Identifier
    binding_revision: Identifier
    revision: Annotated[int, Field(ge=1, lt=2**63)]
    bindings_digest: Digest
    actor_id: str
    created_at: str


class BindingRevisionPage(Contract):
    items: tuple[BindingRevisionMetadata, ...]
    next_before_revision: int | None


@dataclass(frozen=True)
class BindingRevisionRecord:
    metadata: BindingRevisionMetadata
    write: BindingRevisionWrite


@dataclass(frozen=True)
class ArtifactBytes:
    """Approved executable bytes; hosts must not execute them during transfer."""

    digest: str
    content: bytes


@dataclass(frozen=True)
class PrivateCredentialHandle:
    """Opaque worker-side credential; never serialize into APIs or history."""

    scheme: str
    material: str

    def __repr__(self) -> str:
        return f"PrivateCredentialHandle(scheme={self.scheme!r})"


@runtime_checkable
class BindingRepositoryPort(Protocol):
    def put(
        self,
        scope: Scope,
        project_id: str,
        binding_revision: str,
        write: BindingRevisionWrite,
        actor_id: str,
    ) -> BindingRevisionMetadata: ...

    def get(
        self, scope: Scope, project_id: str, binding_revision: str
    ) -> BindingRevisionRecord: ...

    def list(
        self,
        scope: Scope,
        project_id: str,
        limit: int = 50,
        before_revision: int | None = None,
    ) -> BindingRevisionPage: ...


@runtime_checkable
class ArtifactStorePort(Protocol):
    def get(self, scope: Scope, digest: str) -> ArtifactBytes: ...


@runtime_checkable
class SecretReferenceResolverPort(Protocol):
    def resolve(self, scope: Scope, secret_reference: str) -> PrivateCredentialHandle: ...


@runtime_checkable
class WorkerCapabilityPort(Protocol):
    def supports(
        self,
        scope: Scope,
        project_id: str,
        runtime_version: str,
        required_capabilities: tuple[str, ...],
    ) -> bool: ...


_FORBIDDEN_SECRET_KEYS = (
    "secret",
    "password",
    "token",
    "api_key",
    "apikey",
    "client_secret",
    "private_key",
)


def assert_no_secret_values(
    write: BindingRevisionWrite | dict[str, object],
) -> None:
    """Reject payloads that embed secret material instead of opaque references."""

    if isinstance(write, BindingRevisionWrite):
        connections: tuple[object, ...] = tuple(
            entry.model_dump(mode="json") for entry in write.connections
        )
    else:
        raw = write.get("connections")
        if not isinstance(raw, (list, tuple)):
            raise ValueError("BindingRevision connections must be a list")
        connections = tuple(raw)
    for entry in connections:
        if not isinstance(entry, dict):
            raise ValueError("BindingRevision connection entries must be objects")
        for key, value in entry.items():
            if key == "secret_reference":
                continue
            if not isinstance(key, str):
                raise ValueError("BindingRevision keys must be strings")
            lowered = key.lower()
            if any(part in lowered for part in _FORBIDDEN_SECRET_KEYS):
                raise ValueError("BindingRevision must not embed secret fields")
            if isinstance(value, str) and any(
                marker in value.lower() for marker in ("-----begin", "bearer ", "password=")
            ):
                raise ValueError("BindingRevision must not embed secret values")
