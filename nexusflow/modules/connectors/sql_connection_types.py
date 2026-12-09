"""Private SQL connection definitions and metadata-only administration ports."""

import ipaddress
import re
from dataclasses import dataclass, field
from typing import Annotated, Literal, Protocol, runtime_checkable

from pydantic import Field, field_validator

from nexusflow.contracts.models import Contract, Digest, Identifier, Scope

SQLDriver = Literal["postgres", "mysql", "sqlite", "mssql"]


def canonical_sql_host(value: object) -> str:
    """Bounded ASCII hostnames or loopback literals; no DNS or dial."""
    try:
        if type(value) is not str or not 1 <= len(value) <= 253 or not value.isascii():
            raise ValueError
        selected = value.strip().lower()
        if selected in {"localhost", "127.0.0.1", "::1"}:
            return selected
        if selected.endswith("."):
            raise ValueError
        try:
            ipaddress.ip_address(selected)
            return selected
        except ValueError:
            pass
        if "." not in selected or not any(char.isalpha() for char in selected):
            raise ValueError
        if any(
            re.fullmatch(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?", label) is None
            for label in selected.split(".")
        ):
            raise ValueError
        return selected
    except Exception:
        raise ValueError("Invalid SQL host") from None


def canonical_sql_database(value: object) -> str:
    if (
        type(value) is not str
        or not 1 <= len(value) <= 128
        or not value.isascii()
        or re.fullmatch(r"[A-Za-z0-9_./-]+", value) is None
        or ".." in value
    ):
        raise ValueError("Invalid SQL database name")
    return value


class SQLConnectionWrite(Contract):
    connector_type: Literal["sql"] = "sql"
    connector_version: Literal["1.0.0"] = "1.0.0"
    driver: SQLDriver
    host: Annotated[str, Field(min_length=1, max_length=253, repr=False)]
    port: Annotated[int, Field(strict=True, ge=1, le=65535, repr=False)] = 5432
    database: Annotated[str, Field(min_length=1, max_length=128, repr=False)]
    secret_reference: Identifier | None = Field(default=None, repr=False)

    @field_validator("host", mode="before")
    @classmethod
    def host_name(cls, value: object) -> str:
        return canonical_sql_host(value)

    @field_validator("database", mode="before")
    @classmethod
    def database_name(cls, value: object) -> str:
        return canonical_sql_database(value)


class SQLConnectionMetadata(Contract):
    scope: Scope
    connection_id: Identifier
    connection_revision: Identifier
    revision: Annotated[int, Field(strict=True, ge=1, lt=2**63)]
    connector_type: Literal["sql"] = "sql"
    connector_version: Literal["1.0.0"] = "1.0.0"
    driver: SQLDriver
    definition_digest: Digest
    has_secret_reference: bool
    actor_id: Identifier
    created_at: Annotated[str, Field(min_length=1, max_length=64)]


class SQLConnectionPage(Contract):
    items: Annotated[tuple[SQLConnectionMetadata, ...], Field(max_length=50)]
    next_before_revision: Annotated[int, Field(strict=True, ge=1, lt=2**63)] | None


@dataclass(frozen=True)
class SQLConnectionRecord:
    metadata: SQLConnectionMetadata
    definition_json: str = field(repr=False)


@runtime_checkable
class SQLConnectionRepository(Protocol):
    def put(
        self,
        scope: Scope,
        connection_id: str,
        connection_revision: str,
        request: SQLConnectionWrite,
        actor_id: str,
    ) -> SQLConnectionMetadata: ...

    def get(
        self, scope: Scope, connection_id: str, connection_revision: str
    ) -> SQLConnectionRecord: ...

    def metadata(
        self, scope: Scope, connection_id: str, connection_revision: str
    ) -> SQLConnectionMetadata: ...

    def list(
        self, scope: Scope, connection_id: str, limit: int = 25, before_revision: int | None = None
    ) -> SQLConnectionPage: ...
