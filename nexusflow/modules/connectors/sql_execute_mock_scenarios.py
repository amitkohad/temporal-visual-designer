"""Bounded immutable host-provided SQL execute mock fixtures; no dial."""

from typing import Any

from pydantic import TypeAdapter

from nexusflow.contracts.models import Identifier, Scope
from nexusflow.modules.connectors.sql_activity_types import bounded_sql_parameters
from nexusflow.modules.connectors.sql_execute_activity_types import (
    normalize_sql_execute_statement,
)
from nexusflow.modules.connectors.sql_execute_mock_types import (
    SQLExecuteMockError,
    SQLExecuteMockScenario,
)
from nexusflow.modules.project_versioning.canonical import canonical, digest

_STATUSES = frozenset({"applied", "already_applied", "rejected", "ambiguous"})


def _scope(value: Scope) -> Scope:
    if type(value) is not Scope:
        raise ValueError
    return Scope.model_validate(
        {"organization_id": value.organization_id, "environment_id": value.environment_id},
        strict=True,
    )


def _identifier(value: str) -> str:
    if type(value) is not str:
        raise ValueError
    return TypeAdapter(Identifier).validate_python(value, strict=True)


def checked_sql_execute_scenario(value: SQLExecuteMockScenario) -> SQLExecuteMockScenario:
    """Validate strict private fields and return an independent immutable snapshot."""
    try:
        if type(value) is not SQLExecuteMockScenario:
            raise ValueError
        scope = _scope(value.scope)
        connection_id = _identifier(value.connection_id)
        revision = _identifier(value.connection_revision)
        statement = normalize_sql_execute_statement(value.expected_statement)
        parameters = bounded_sql_parameters(value.expected_parameters)
        if value.status not in _STATUSES:
            raise ValueError
        if (
            type(value.rows_affected) is not int
            or not 0 <= value.rows_affected <= 1_000_000
            or type(value.max_rows_affected) is not int
            or not 0 <= value.max_rows_affected <= 1_000_000
            or value.rows_affected > value.max_rows_affected
        ):
            raise ValueError
        idempotency_key = (
            None
            if value.expected_idempotency_key is None
            else _identifier(value.expected_idempotency_key)
        )
        return SQLExecuteMockScenario(
            scope=scope,
            connection_id=connection_id,
            connection_revision=revision,
            expected_statement=statement,
            expected_parameters=parameters,
            status=value.status,
            rows_affected=value.rows_affected,
            expected_idempotency_key=idempotency_key,
            max_rows_affected=value.max_rows_affected,
        )
    except SQLExecuteMockError:
        raise
    except Exception as error:
        raise SQLExecuteMockError("invalid_request") from error


def sql_execute_scenario_digest(value: SQLExecuteMockScenario) -> str:
    scenario = checked_sql_execute_scenario(value)
    payload: dict[str, Any] = {
        "kind": "sql-execute-mock-fixture-v1",
        "statement": scenario.expected_statement,
        "parameters": scenario.expected_parameters,
        "status": scenario.status,
        "rows_affected": scenario.rows_affected,
        "idempotency_key": scenario.expected_idempotency_key,
        "max_rows_affected": scenario.max_rows_affected,
    }
    return digest(payload)


def sql_execute_scenario_document(value: SQLExecuteMockScenario) -> str:
    scenario = checked_sql_execute_scenario(value)
    return canonical(
        {
            "kind": "sql-execute-mock-fixture-v1",
            "organization_id": scenario.scope.organization_id,
            "environment_id": scenario.scope.environment_id,
            "connection_id": scenario.connection_id,
            "connection_revision": scenario.connection_revision,
            "statement": scenario.expected_statement,
            "parameters": scenario.expected_parameters,
            "status": scenario.status,
            "rows_affected": scenario.rows_affected,
            "idempotency_key": scenario.expected_idempotency_key,
            "max_rows_affected": scenario.max_rows_affected,
        }
    )
