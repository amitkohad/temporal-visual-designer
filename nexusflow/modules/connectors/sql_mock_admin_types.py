"""JSON-only SQL fixture administration; identities come from the authorized route."""

from typing import Annotated, Literal, Protocol, get_args

from pydantic import Field, JsonValue, field_validator

from nexusflow.contracts.models import Contract, Digest, Identifier, Scope
from nexusflow.modules.connectors.sql_activity_types import (
    bounded_sql_parameters,
    normalize_sql_statement,
)
from nexusflow.modules.connectors.sql_mock_types import SQLMockScenario


class SQLMockFixtureWrite(Contract):
    statement: Annotated[str, Field(min_length=1, max_length=65536, repr=False)]
    parameters: dict[str, JsonValue] | list[JsonValue] = Field(default_factory=dict, repr=False)
    row_count: Annotated[int, Field(strict=True, ge=0, le=10000)]
    columns: Annotated[tuple[str, ...], Field(max_length=256)]
    max_rows: Annotated[int, Field(strict=True, ge=1, le=1000)] = 100
    max_cell_chars: Annotated[int, Field(strict=True, ge=1, le=4096)] = 256

    @field_validator("statement", mode="before")
    @classmethod
    def read_only_statement(cls, value: object) -> str:
        return normalize_sql_statement(value)

    @field_validator("parameters", mode="before")
    @classmethod
    def parameter_tree(cls, value: object) -> dict[str, JsonValue] | list[JsonValue]:
        return bounded_sql_parameters(value)

    @field_validator("columns", mode="before")
    @classmethod
    def column_names(cls, value: object) -> tuple[str, ...]:
        if not isinstance(value, (list, tuple)) or type(value) not in (list, tuple):
            raise ValueError("Bounded column name list required")
        if len(value) > 256:
            raise ValueError("Bounded column name list required")
        names: list[str] = []
        for item in value:
            if type(item) is not str or not 1 <= len(item) <= 128 or not item.isascii():
                raise ValueError("Invalid SQL column name")
            names.append(item)
        return tuple(names)


class SQLMockFixtureMetadata(Contract):
    scope: Scope
    connection_id: Identifier
    connection_revision: Identifier
    fixture_digest: Digest
    stored_bytes: Annotated[int, Field(strict=True, ge=1, le=12582912)]


class SQLMockFixtureReceipt(Contract):
    scope: Scope
    connection_id: Identifier
    connection_revision: Identifier
    fixture_digest: Digest
    stored_bytes: Annotated[int, Field(strict=True, ge=1, le=12582912)]


class SQLMockFixtureStore(Protocol):
    def put(self, value: SQLMockScenario) -> SQLMockFixtureReceipt: ...

    def get(
        self,
        scope: Scope,
        connection_id: str,
        connection_revision: str,
        fixture_digest: str,
    ) -> SQLMockScenario | None: ...

    def list(
        self,
        scope: Scope,
        *,
        connection_id: str | None = None,
        limit: int = 50,
    ) -> tuple[SQLMockFixtureMetadata, ...]: ...


SQLMockFixtureAdminErrorCode = Literal[
    "invalid_request", "forbidden", "not_found", "conflict", "limit_exceeded", "unavailable"
]


class SQLMockFixtureAdminError(Exception):
    def __init__(self, code: SQLMockFixtureAdminErrorCode) -> None:
        self.code: SQLMockFixtureAdminErrorCode = (
            code
            if type(code) is str and code in get_args(SQLMockFixtureAdminErrorCode)
            else "unavailable"
        )
        super().__init__("SQL mock fixture administration failed")
