"""Private SQL execute mock scenario value objects; no database dial."""

from dataclasses import dataclass, field
from typing import Literal

from pydantic import JsonValue

from nexusflow.contracts.models import Scope
from nexusflow.modules.connectors.sql_execute_activity_types import SQLExecuteStatus


@dataclass(frozen=True)
class SQLExecuteMockScenario:
    scope: Scope
    connection_id: str
    connection_revision: str
    expected_statement: str = field(repr=False)
    expected_parameters: dict[str, JsonValue] | list[JsonValue] = field(repr=False)
    status: SQLExecuteStatus
    rows_affected: int
    expected_idempotency_key: str | None = None
    max_rows_affected: int = 10_000


SQLExecuteMockErrorCode = Literal[
    "invalid_request",
    "forbidden",
    "not_found",
    "fixture_mismatch",
    "unavailable",
    "timeout",
]


class SQLExecuteMockError(Exception):
    def __init__(self, code: SQLExecuteMockErrorCode) -> None:
        self.code = code
        self.retryable = False
        super().__init__("SQL execute mock fixture failed")
