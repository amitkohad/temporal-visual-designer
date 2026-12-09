"""Explicit Dev-only SQL mocks without a live database fallback."""

import asyncio
import math
from collections.abc import Callable

from pydantic import TypeAdapter

from nexusflow.contracts.models import Identifier, Scope
from nexusflow.modules.connectors.sql_activity_types import (
    SQLQueryActivityInput,
    SQLQueryActivityOutput,
)
from nexusflow.modules.connectors.sql_mock_admin_types import SQLMockFixtureStore
from nexusflow.modules.connectors.sql_mock_scenarios import sql_scenario_digest
from nexusflow.modules.connectors.sql_mock_types import SQLMockError
from nexusflow.modules.project_versioning.canonical import canonical


class SQLMockExecutor:
    """Match pinned fixtures exactly; never dial a database or fall back to live."""

    def __init__(
        self,
        store: SQLMockFixtureStore,
        authorize: Callable[[Scope, str], str],
        *,
        timeout_seconds: float = 5,
    ) -> None:
        if (
            type(timeout_seconds) not in (int, float)
            or not 0 < timeout_seconds <= 30
            or not math.isfinite(timeout_seconds)
        ):
            raise ValueError("Invalid SQL mock timeout")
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
        inputs: SQLQueryActivityInput,
    ) -> SQLQueryActivityOutput:
        try:
            selected_scope = self._scope(scope)
            TypeAdapter(Identifier).validate_python(operation_id, strict=True)
            if type(inputs) is not SQLQueryActivityInput:
                raise ValueError
            if inputs.execution_mode != "mock" or inputs.fixture_digest is None:
                raise SQLMockError("forbidden")
            actor = self.authorize(selected_scope, inputs.connection_id)
            TypeAdapter(Identifier).validate_python(actor, strict=True)
        except SQLMockError:
            raise
        except PermissionError as error:
            raise SQLMockError("forbidden") from error
        except Exception as error:
            raise SQLMockError("invalid_request") from error

        async with asyncio.timeout(self.timeout_seconds):
            scenario = self.store.get(
                selected_scope,
                inputs.connection_id,
                inputs.connection_revision,
                inputs.fixture_digest,
            )
            if scenario is None:
                raise SQLMockError("not_found")
            if sql_scenario_digest(scenario) != inputs.fixture_digest:
                raise SQLMockError("fixture_mismatch")
            if scenario.expected_statement != inputs.statement or canonical(
                scenario.expected_parameters
            ) != canonical(inputs.parameters):
                raise SQLMockError("fixture_mismatch")
            row_count = min(scenario.row_count, inputs.max_rows, scenario.max_rows)
            return SQLQueryActivityOutput(
                operation_id=operation_id,
                execution_mode="mock",
                row_count=row_count,
                columns=scenario.columns,
            )
