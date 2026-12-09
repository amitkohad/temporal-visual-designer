"""Private SQL mock scenario value objects; no database dial."""

from dataclasses import dataclass, field
from typing import Literal

from pydantic import JsonValue

from nexusflow.contracts.models import Scope


@dataclass(frozen=True)
class SQLMockScenario:
    scope: Scope
    connection_id: str
    connection_revision: str
    expected_statement: str = field(repr=False)
    expected_parameters: dict[str, JsonValue] | list[JsonValue] = field(repr=False)
    row_count: int
    columns: tuple[str, ...]
    max_rows: int = 100
    max_cell_chars: int = 256


SQLMockErrorCode = Literal[
    "invalid_request",
    "forbidden",
    "not_found",
    "fixture_mismatch",
    "unavailable",
    "timeout",
]


class SQLMockError(Exception):
    def __init__(self, code: SQLMockErrorCode) -> None:
        self.code = code
        self.retryable = False
        super().__init__("SQL mock fixture failed")
