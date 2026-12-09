"""Internal SQL execute activity mapping; acceptance metadata only in outputs."""

import asyncio
import math

from nexusflow.contracts.models import Scope
from nexusflow.modules.connectors.sql_execute_activity_types import (
    SQLExecuteActivityError,
    SQLExecuteActivityInput,
    SQLExecuteActivityMockExecutor,
    SQLExecuteActivityOutput,
)
from nexusflow.modules.connectors.sql_execute_mock_types import SQLExecuteMockError
from nexusflow.modules.project_versioning.canonical import canonical


class SQLExecuteActivityAdapter:
    def __init__(
        self,
        *,
        mock: SQLExecuteActivityMockExecutor | None = None,
        timeout_seconds: float = 30,
    ) -> None:
        if (
            type(timeout_seconds) not in (int, float)
            or not 0 < timeout_seconds <= 30
            or not math.isfinite(timeout_seconds)
        ):
            raise ValueError("Invalid SQL execute activity timeout")
        self.mock = mock
        self.timeout_seconds = float(timeout_seconds)

    @staticmethod
    def _inputs(value: SQLExecuteActivityInput | dict[str, object]) -> SQLExecuteActivityInput:
        if type(value) is SQLExecuteActivityInput:
            raw = {
                "connection_id": value.connection_id,
                "connection_revision": value.connection_revision,
                "execution_mode": value.execution_mode,
                "fixture_digest": value.fixture_digest,
                "statement": value.statement,
                "parameters": value.parameters,
                "idempotency_key": value.idempotency_key,
                "max_rows_affected": value.max_rows_affected,
            }
        elif type(value) is dict:
            raw = value
        else:
            raise ValueError
        selected = SQLExecuteActivityInput.model_validate(raw, strict=True)
        encoded = canonical(
            {
                "connection_id": selected.connection_id,
                "connection_revision": selected.connection_revision,
                "execution_mode": selected.execution_mode,
                "fixture_digest": selected.fixture_digest,
                "statement": selected.statement,
                "parameters": selected.parameters,
                "idempotency_key": selected.idempotency_key,
                "max_rows_affected": selected.max_rows_affected,
            }
        )
        return SQLExecuteActivityInput.model_validate_json(encoded, strict=True)

    async def execute(
        self,
        scope: Scope,
        operation_id: str,
        inputs: SQLExecuteActivityInput | dict[str, object],
    ) -> SQLExecuteActivityOutput:
        try:
            selected = self._inputs(inputs)
        except Exception as error:
            raise SQLExecuteActivityError("invalid_request") from error
        if selected.execution_mode != "mock" or selected.fixture_digest is None:
            raise SQLExecuteActivityError("forbidden")
        if self.mock is None:
            raise SQLExecuteActivityError("unavailable")
        try:
            async with asyncio.timeout(self.timeout_seconds):
                result = await self.mock.execute(scope, operation_id, selected)
        except TimeoutError as error:
            raise SQLExecuteActivityError("timeout") from error
        except asyncio.CancelledError:
            raise
        except SQLExecuteMockError as error:
            raise SQLExecuteActivityError(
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
        except SQLExecuteActivityError:
            raise
        except Exception as error:
            raise SQLExecuteActivityError("unavailable") from error
        try:
            if type(result) is not SQLExecuteActivityOutput:
                raise ValueError
            if (
                result.operation_id != operation_id
                or result.execution_mode != "mock"
                or result.rows_affected > selected.max_rows_affected
                or result.idempotency_key != selected.idempotency_key
            ):
                raise ValueError
            return SQLExecuteActivityOutput.model_validate(
                result.model_dump(mode="python"), strict=True
            )
        except Exception as error:
            raise SQLExecuteActivityError("invalid_provider_result") from error
