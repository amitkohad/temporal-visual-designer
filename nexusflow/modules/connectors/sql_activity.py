"""Internal SQL query activity mapping; raw row payloads never become outputs."""

import asyncio
import math

from nexusflow.contracts.models import Scope
from nexusflow.modules.connectors.sql_activity_types import (
    SQLActivityError,
    SQLActivityMockExecutor,
    SQLQueryActivityInput,
    SQLQueryActivityOutput,
)
from nexusflow.modules.connectors.sql_mock_types import SQLMockError
from nexusflow.modules.project_versioning.canonical import canonical


class SQLQueryActivityAdapter:
    def __init__(
        self,
        *,
        mock: SQLActivityMockExecutor | None = None,
        timeout_seconds: float = 30,
    ) -> None:
        if (
            type(timeout_seconds) not in (int, float)
            or not 0 < timeout_seconds <= 30
            or not math.isfinite(timeout_seconds)
        ):
            raise ValueError("Invalid SQL query activity timeout")
        self.mock = mock
        self.timeout_seconds = float(timeout_seconds)

    @staticmethod
    def _inputs(value: SQLQueryActivityInput | dict[str, object]) -> SQLQueryActivityInput:
        if type(value) is SQLQueryActivityInput:
            raw = {
                "connection_id": value.connection_id,
                "connection_revision": value.connection_revision,
                "execution_mode": value.execution_mode,
                "fixture_digest": value.fixture_digest,
                "statement": value.statement,
                "parameters": value.parameters,
                "max_rows": value.max_rows,
                "max_cell_chars": value.max_cell_chars,
            }
        elif type(value) is dict:
            raw = value
        else:
            raise ValueError
        selected = SQLQueryActivityInput.model_validate(raw, strict=True)
        encoded = canonical(
            {
                "connection_id": selected.connection_id,
                "connection_revision": selected.connection_revision,
                "execution_mode": selected.execution_mode,
                "fixture_digest": selected.fixture_digest,
                "statement": selected.statement,
                "parameters": selected.parameters,
                "max_rows": selected.max_rows,
                "max_cell_chars": selected.max_cell_chars,
            }
        )
        return SQLQueryActivityInput.model_validate_json(encoded, strict=True)

    async def execute(
        self,
        scope: Scope,
        operation_id: str,
        inputs: SQLQueryActivityInput | dict[str, object],
    ) -> SQLQueryActivityOutput:
        try:
            selected = self._inputs(inputs)
        except Exception as error:
            raise SQLActivityError("invalid_request") from error
        if selected.execution_mode != "mock" or selected.fixture_digest is None:
            raise SQLActivityError("forbidden")
        if self.mock is None:
            raise SQLActivityError("unavailable")
        try:
            async with asyncio.timeout(self.timeout_seconds):
                result = await self.mock.execute(scope, operation_id, selected)
        except TimeoutError as error:
            raise SQLActivityError("timeout") from error
        except asyncio.CancelledError:
            raise
        except SQLMockError as error:
            raise SQLActivityError(
                error.code
                if error.code
                in {
                    "invalid_request",
                    "forbidden",
                    "not_found",
                    "fixture_mismatch",
                    "unavailable",
                    "timeout",
                }
                else "unavailable"
            ) from error
        except SQLActivityError:
            raise
        except Exception as error:
            raise SQLActivityError("unavailable") from error
        try:
            if type(result) is not SQLQueryActivityOutput:
                raise ValueError
            if (
                result.operation_id != operation_id
                or result.execution_mode != "mock"
                or result.row_count > selected.max_rows
            ):
                raise ValueError
            return SQLQueryActivityOutput.model_validate(
                result.model_dump(mode="python"), strict=True
            )
        except Exception as error:
            raise SQLActivityError("invalid_provider_result") from error
