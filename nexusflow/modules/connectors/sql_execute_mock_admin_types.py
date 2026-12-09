"""JSON-only SQL execute fixture administration; identities come from the authorized route."""

from typing import Annotated, Literal, Protocol, get_args

from pydantic import Field, JsonValue, field_validator

from nexusflow.contracts.models import Contract, Digest, Identifier, Scope
from nexusflow.modules.connectors.sql_activity_types import bounded_sql_parameters
from nexusflow.modules.connectors.sql_execute_activity_types import (
    SQLExecuteStatus,
    normalize_sql_execute_statement,
)
from nexusflow.modules.connectors.sql_execute_mock_types import SQLExecuteMockScenario


class SQLExecuteMockFixtureWrite(Contract):
    statement: Annotated[str, Field(min_length=1, max_length=65536, repr=False)]
    parameters: dict[str, JsonValue] | list[JsonValue] = Field(default_factory=dict, repr=False)
    status: SQLExecuteStatus
    rows_affected: Annotated[int, Field(strict=True, ge=0, le=1_000_000)]
    idempotency_key: Identifier | None = None
    max_rows_affected: Annotated[int, Field(strict=True, ge=0, le=1_000_000)] = 10_000

    @field_validator("statement", mode="before")
    @classmethod
    def execute_statement(cls, value: object) -> str:
        return normalize_sql_execute_statement(value)

    @field_validator("parameters", mode="before")
    @classmethod
    def parameter_tree(cls, value: object) -> dict[str, JsonValue] | list[JsonValue]:
        return bounded_sql_parameters(value)


class SQLExecuteMockFixtureMetadata(Contract):
    scope: Scope
    connection_id: Identifier
    connection_revision: Identifier
    fixture_digest: Digest
    stored_bytes: Annotated[int, Field(strict=True, ge=1, le=12582912)]


class SQLExecuteMockFixtureReceipt(Contract):
    scope: Scope
    connection_id: Identifier
    connection_revision: Identifier
    fixture_digest: Digest
    stored_bytes: Annotated[int, Field(strict=True, ge=1, le=12582912)]


class SQLExecuteMockFixtureStore(Protocol):
    def put(self, value: SQLExecuteMockScenario) -> SQLExecuteMockFixtureReceipt: ...

    def get(
        self,
        scope: Scope,
        connection_id: str,
        connection_revision: str,
        fixture_digest: str,
    ) -> SQLExecuteMockScenario | None: ...

    def list(
        self,
        scope: Scope,
        *,
        connection_id: str | None = None,
        limit: int = 50,
    ) -> tuple[SQLExecuteMockFixtureMetadata, ...]: ...


SQLExecuteMockFixtureAdminErrorCode = Literal[
    "invalid_request", "forbidden", "not_found", "conflict", "limit_exceeded", "unavailable"
]


class SQLExecuteMockFixtureAdminError(Exception):
    def __init__(self, code: SQLExecuteMockFixtureAdminErrorCode) -> None:
        self.code: SQLExecuteMockFixtureAdminErrorCode = (
            code
            if type(code) is str and code in get_args(SQLExecuteMockFixtureAdminErrorCode)
            else "unavailable"
        )
        super().__init__("SQL execute mock fixture administration failed")
