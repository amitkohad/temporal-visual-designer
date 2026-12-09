"""Explicit Dev-only SQL execute mocks without a live database fallback."""

import asyncio
import math
from collections.abc import Callable

from pydantic import TypeAdapter

from nexusflow.contracts.models import Identifier, Scope
from nexusflow.modules.connectors.sql_execute_activity_types import (
    SQLExecuteActivityInput,
    SQLExecuteActivityOutput,
)
from nexusflow.modules.connectors.sql_execute_mock_admin_types import (
    SQLExecuteMockFixtureStore,
)
from nexusflow.modules.connectors.sql_execute_mock_scenarios import (
    sql_execute_scenario_digest,
)
from nexusflow.modules.connectors.sql_execute_mock_types import SQLExecuteMockError
from nexusflow.modules.project_versioning.canonical import canonical


class SQLExecuteMockExecutor:
    """Match pinned execute fixtures exactly; never dial a database or fall back."""

    def __init__(
        self,
        store: SQLExecuteMockFixtureStore,
        authorize: Callable[[Scope, str], str],
        *,
        timeout_seconds: float = 5,
    ) -> None:
        if (
            type(timeout_seconds) not in (int, float)
            or not 0 < timeout_seconds <= 30
            or not math.isfinite(timeout_seconds)
        ):
            raise ValueError("Invalid SQL execute mock timeout")
        self.store = store
        self.authorize = authorize
        self.timeout_seconds = float(timeout_seconds)

    @staticmethod
    def _scope(value: Scope) -> Scope:
        if type(value) is not Scope:
            raise ValueError
        return Scope.model_validate(
            {"organization_id": value.organization_id, "environment_id": value.environment_id},
            strict=True,
        )

    async def execute(
        self,
        scope: Scope,
        operation_id: str,
        inputs: SQLExecuteActivityInput,
    ) -> SQLExecuteActivityOutput:
        try:
            selected_scope = self._scope(scope)
            TypeAdapter(Identifier).validate_python(operation_id, strict=True)
            if type(inputs) is not SQLExecuteActivityInput:
                raise ValueError
            if inputs.execution_mode != "mock" or inputs.fixture_digest is None:
                raise SQLExecuteMockError("forbidden")
            actor = self.authorize(selected_scope, inputs.connection_id)
            TypeAdapter(Identifier).validate_python(actor, strict=True)
        except SQLExecuteMockError:
            raise
        except PermissionError as error:
            raise SQLExecuteMockError("forbidden") from error
        except Exception as error:
            raise SQLExecuteMockError("invalid_request") from error

        async with asyncio.timeout(self.timeout_seconds):
            scenario = self.store.get(
                selected_scope,
                inputs.connection_id,
                inputs.connection_revision,
                inputs.fixture_digest,
            )
            if scenario is None:
                raise SQLExecuteMockError("not_found")
            if sql_execute_scenario_digest(scenario) != inputs.fixture_digest:
                raise SQLExecuteMockError("fixture_mismatch")
            if scenario.expected_statement != inputs.statement or canonical(
                scenario.expected_parameters
            ) != canonical(inputs.parameters):
                raise SQLExecuteMockError("fixture_mismatch")
            if (
                scenario.expected_idempotency_key is not None
                and scenario.expected_idempotency_key != inputs.idempotency_key
            ):
                raise SQLExecuteMockError("fixture_mismatch")
            rows = min(
                scenario.rows_affected, inputs.max_rows_affected, scenario.max_rows_affected
            )
            return SQLExecuteActivityOutput(
                operation_id=operation_id,
                execution_mode="mock",
                status=scenario.status,
                rows_affected=rows,
                idempotency_key=inputs.idempotency_key,
            )
