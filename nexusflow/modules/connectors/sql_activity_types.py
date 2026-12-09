"""SQL query activity contracts; business input never selects scope or operation ID."""

from __future__ import annotations

import math
import re
from typing import Annotated, Literal, Protocol, get_args

from pydantic import Field, JsonValue, field_validator, model_validator

from nexusflow.contracts.models import Contract, Digest, Identifier, Scope
from nexusflow.modules.project_versioning.canonical import canonical

_WRITE_PREFIX = re.compile(
    r"^(insert|update|delete|merge|replace|truncate|drop|alter|create|grant|revoke|"
    r"call|exec|execute|attach|detach|pragma|vacuum|analyze|reindex|copy|load|"
    r"unload|refresh|set|use|begin|commit|rollback|savepoint|lock|unlock)\b",
    re.IGNORECASE,
)
_COMMENT_PREFIX = re.compile(r"^(\s|--[^\n]*\n|/\*.*?\*/)*", re.DOTALL)


def normalize_sql_statement(value: object) -> str:
    """Bound UTF-8 statement text and reject multi-statement / write prefixes."""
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
    if _WRITE_PREFIX.match(head) is not None:
        raise ValueError("Only parameterized READ queries are supported")
    if not re.match(r"^(select|with)\b", head, flags=re.IGNORECASE):
        raise ValueError("Only parameterized READ queries are supported")
    # Reject write verbs anywhere after a WITH/SELECT head (CTE mutations, SELECT INTO, etc.).
    if re.search(
        r"\b(insert|update|delete|merge|replace|truncate|drop|alter|create|grant|revoke|"
        r"call|exec|execute|into)\b",
        head,
        flags=re.IGNORECASE,
    ):
        raise ValueError("Only parameterized READ queries are supported")
    return value.strip()


def bounded_sql_parameters(value: object) -> dict[str, JsonValue] | list[JsonValue]:
    """Accept named object or positional array parameters with HTTP-like bounds."""
    if value is None:
        return {}
    if type(value) not in (dict, list):
        raise ValueError("SQL parameters must be a JSON object or array")
    pending: list[tuple[object, int]] = [(value, 0)]
    visited: set[int] = set()
    count = 0
    characters = 0
    while pending:
        item, depth = pending.pop()
        count += 1
        if count > 10000 or depth > 32:
            raise ValueError("SQL parameters exceed structural limits")
        if isinstance(item, (dict, list)) and type(item) in (dict, list):
            if len(item) + len(pending) + count > 10000:
                raise ValueError("SQL parameters exceed structural limits")
            if id(item) in visited:
                raise ValueError("SQL parameters must be a tree")
            visited.add(id(item))
            if type(item) is dict:
                if any(type(key) is not str for key in item):
                    raise ValueError("SQL parameter object keys must be strings")
                characters += sum(len(key) for key in item)
                pending.extend((child, depth + 1) for child in item.values())
            else:
                pending.extend((child, depth + 1) for child in item)
        elif item is not None and type(item) not in (str, int, float, bool):
            raise ValueError("SQL parameters contain unsupported values")
        elif type(item) is float and not math.isfinite(item):
            raise ValueError("SQL parameters contain unsupported values")
        elif type(item) is str:
            characters += len(item)
        if characters > 1048576:
            raise ValueError("SQL parameters exceed byte limit")
    if len(canonical(value).encode("utf-8")) > 1048576:
        raise ValueError("SQL parameters exceed byte limit")
    return value  # type: ignore[return-value]


class SQLQueryActivityInput(Contract):
    connection_id: Identifier
    connection_revision: Identifier
    execution_mode: Literal["live", "mock"]
    fixture_digest: Digest | None = None
    statement: Annotated[str, Field(min_length=1, max_length=65536, repr=False)]
    parameters: dict[str, JsonValue] | list[JsonValue] = Field(default_factory=dict, repr=False)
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

    @model_validator(mode="after")
    def supported_combination(self) -> SQLQueryActivityInput:
        if (self.execution_mode == "mock") != (self.fixture_digest is not None):
            raise ValueError("Only mock execution requires a fixture digest")
        return self


class SQLQueryActivityOutput(Contract):
    operation_id: Identifier
    execution_mode: Literal["live", "mock"]
    row_count: Annotated[int, Field(strict=True, ge=0, le=10000)]
    columns: Annotated[tuple[str, ...], Field(max_length=256)]


class SQLActivityMockExecutor(Protocol):
    async def execute(
        self,
        scope: Scope,
        operation_id: str,
        inputs: SQLQueryActivityInput,
    ) -> SQLQueryActivityOutput: ...


SQLActivityErrorCode = Literal[
    "invalid_request",
    "forbidden",
    "credentials_required",
    "not_found",
    "fixture_mismatch",
    "unavailable",
    "timeout",
    "invalid_provider_result",
]


class SQLActivityError(Exception):
    def __init__(self, code: SQLActivityErrorCode) -> None:
        self.code: SQLActivityErrorCode = (
            code if type(code) is str and code in get_args(SQLActivityErrorCode) else "unavailable"
        )
        self.retryable = False
        self.delivery_may_have_occurred = False
        super().__init__("SQL query activity failed")
