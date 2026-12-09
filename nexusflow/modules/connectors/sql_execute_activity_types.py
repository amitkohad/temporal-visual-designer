"""SQL execute activity contracts; business input never selects scope or operation ID."""

from __future__ import annotations

import re
from typing import Annotated, Literal, Protocol, get_args

from pydantic import Field, JsonValue, field_validator, model_validator

from nexusflow.contracts.models import Contract, Digest, Identifier, Scope
from nexusflow.modules.connectors.sql_activity_types import bounded_sql_parameters

_COMMENT_PREFIX = re.compile(r"^(\s|--[^\n]*\n|/\*.*?\*/)*", re.DOTALL)
_EXECUTE_PREFIX = re.compile(
    r"^(insert|update|delete|merge|replace|truncate|create|alter|drop)\b",
    re.IGNORECASE,
)
_FORBIDDEN_HEAD = re.compile(
    r"^(select|with|call|exec|execute|attach|detach|pragma|vacuum|analyze|reindex|"
    r"copy|load|unload|refresh|set|use|begin|commit|rollback|savepoint|lock|unlock|"
    r"grant|revoke)\b",
    re.IGNORECASE,
)


def normalize_sql_execute_statement(value: object) -> str:
    """Bound UTF-8 statement text and accept write / DDL-safe execute prefixes only."""
    if type(value) is not str or not 1 <= len(value) <= 65536 or "\x00" in value:
        raise ValueError("Bounded SQL statement required")
    if len(value.encode("utf-8")) > 65536:
        raise ValueError("Bounded SQL statement required")
    stripped = value.strip()
    if stripped.endswith(";"):
        stripped = stripped[:-1].rstrip()
    if ";" in stripped:
        raise ValueError("Multi-statement SQL is not supported")
    head = _COMMENT_PREFIX.sub("", stripped).lstrip()
    if not head:
        raise ValueError("Bounded SQL statement required")
    if _FORBIDDEN_HEAD.match(head) is not None:
        raise ValueError("Only parameterized write or DDL-safe execute statements are supported")
    if _EXECUTE_PREFIX.match(head) is None:
        raise ValueError("Only parameterized write or DDL-safe execute statements are supported")
    return value.strip()


class SQLExecuteActivityInput(Contract):
    connection_id: Identifier
    connection_revision: Identifier
    execution_mode: Literal["live", "mock"]
    fixture_digest: Digest | None = None
    statement: Annotated[str, Field(min_length=1, max_length=65536, repr=False)]
    parameters: dict[str, JsonValue] | list[JsonValue] = Field(default_factory=dict, repr=False)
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

    @model_validator(mode="after")
    def supported_combination(self) -> SQLExecuteActivityInput:
        if (self.execution_mode == "mock") != (self.fixture_digest is not None):
            raise ValueError("Only mock execution requires a fixture digest")
        return self


SQLExecuteStatus = Literal["applied", "already_applied", "rejected", "ambiguous"]


class SQLExecuteActivityOutput(Contract):
    operation_id: Identifier
    execution_mode: Literal["live", "mock"]
    status: SQLExecuteStatus
    rows_affected: Annotated[int, Field(strict=True, ge=0, le=1_000_000)]
    idempotency_key: Identifier | None = None


class SQLExecuteActivityMockExecutor(Protocol):
    async def execute(
        self,
        scope: Scope,
        operation_id: str,
        inputs: SQLExecuteActivityInput,
    ) -> SQLExecuteActivityOutput: ...


SQLExecuteActivityErrorCode = Literal[
    "invalid_request",
    "forbidden",
    "credentials_required",
    "not_found",
    "fixture_mismatch",
    "unavailable",
    "timeout",
    "invalid_provider_result",
]


class SQLExecuteActivityError(Exception):
    def __init__(self, code: SQLExecuteActivityErrorCode) -> None:
        self.code: SQLExecuteActivityErrorCode = (
            code
            if type(code) is str and code in get_args(SQLExecuteActivityErrorCode)
            else "unavailable"
        )
        self.retryable = False
        self.delivery_may_have_occurred = self.code == "unavailable"
        super().__init__("SQL execute activity failed")
