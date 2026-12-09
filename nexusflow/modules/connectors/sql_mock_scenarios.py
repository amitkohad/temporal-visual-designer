"""Bounded immutable host-provided SQL mock fixtures; no execution or persistence."""

from typing import Any

from pydantic import TypeAdapter

from nexusflow.contracts.models import Identifier, Scope
from nexusflow.modules.connectors.sql_activity_types import (
    bounded_sql_parameters,
    normalize_sql_statement,
)
from nexusflow.modules.connectors.sql_mock_types import SQLMockError, SQLMockScenario
from nexusflow.modules.project_versioning.canonical import canonical, digest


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


def checked_sql_scenario(value: SQLMockScenario) -> SQLMockScenario:
    """Validate strict private fields and return an independent immutable snapshot."""
    try:
        if type(value) is not SQLMockScenario:
            raise ValueError
        scope = _scope(value.scope)
        connection_id = _identifier(value.connection_id)
        revision = _identifier(value.connection_revision)
        statement = normalize_sql_statement(value.expected_statement)
        parameters = bounded_sql_parameters(value.expected_parameters)
        if (
            type(value.row_count) is not int
            or not 0 <= value.row_count <= 10000
            or type(value.columns) is not tuple
            or len(value.columns) > 256
            or any(
                type(name) is not str or not 1 <= len(name) <= 128 or not name.isascii()
                for name in value.columns
            )
            or type(value.max_rows) is not int
            or not 1 <= value.max_rows <= 1000
            or type(value.max_cell_chars) is not int
            or not 1 <= value.max_cell_chars <= 4096
        ):
            raise ValueError
        if value.row_count > value.max_rows:
            raise ValueError
        return SQLMockScenario(
            scope=scope,
            connection_id=connection_id,
            connection_revision=revision,
            expected_statement=statement,
            expected_parameters=parameters,
            row_count=value.row_count,
            columns=tuple(value.columns),
            max_rows=value.max_rows,
            max_cell_chars=value.max_cell_chars,
        )
    except SQLMockError:
        raise
    except Exception as error:
        raise SQLMockError("invalid_request") from error


def sql_scenario_digest(value: SQLMockScenario) -> str:
    scenario = checked_sql_scenario(value)
    payload: dict[str, Any] = {
        "kind": "sql-mock-fixture-v1",
        "statement": scenario.expected_statement,
        "parameters": scenario.expected_parameters,
        "row_count": scenario.row_count,
        "columns": list(scenario.columns),
        "max_rows": scenario.max_rows,
        "max_cell_chars": scenario.max_cell_chars,
    }
    return digest(payload)


def sql_scenario_document(value: SQLMockScenario) -> str:
    scenario = checked_sql_scenario(value)
    return canonical(
        {
            "kind": "sql-mock-fixture-v1",
            "organization_id": scenario.scope.organization_id,
            "environment_id": scenario.scope.environment_id,
            "connection_id": scenario.connection_id,
            "connection_revision": scenario.connection_revision,
            "statement": scenario.expected_statement,
            "parameters": scenario.expected_parameters,
            "row_count": scenario.row_count,
            "columns": list(scenario.columns),
            "max_rows": scenario.max_rows,
            "max_cell_chars": scenario.max_cell_chars,
        }
    )
