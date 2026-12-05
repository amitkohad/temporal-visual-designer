"""Authoring validation for Workflow Variables (`set_data`) assign mappings."""

from __future__ import annotations

import pytest

from nexusflow.modules.designer_forms.variables import (
    default_variable_assign_mapping,
    parse_variable_assign_mapping,
    variable_assign_problem,
)


def test_default_mapping_is_schema_typed_literal() -> None:
    mapping = default_variable_assign_mapping()
    parsed = parse_variable_assign_mapping(mapping)
    assert parsed.schema_version == "0.1"
    assert parsed.name == "status"
    assert parsed.value_type == "string"
    assert parsed.source.kind == "literal"


def test_rejects_secret_like_names() -> None:
    problem = variable_assign_problem(
        {
            "schema_version": "0.1",
            "name": "api_token",
            "value_type": "string",
            "source": {"kind": "literal", "value": "x"},
        }
    )
    assert problem is not None
    assert "secret" in problem.lower()


@pytest.mark.parametrize(
    "mapping",
    [
        {
            "schema_version": "0.1",
            "name": "ready",
            "value_type": "boolean",
            "source": {"kind": "literal", "value": True},
        },
        {
            "schema_version": "0.1",
            "name": "count",
            "value_type": "integer",
            "source": {"kind": "literal", "value": 3},
        },
        {
            "schema_version": "0.1",
            "name": "employee_id",
            "value_type": "string",
            "source": {"kind": "input", "path": "/employee"},
        },
        {
            "schema_version": "0.1",
            "name": "status_code",
            "value_type": "integer",
            "source": {"kind": "step", "node_id": "http-1", "path": "/status_code"},
        },
    ],
)
def test_accepts_literal_input_and_step_sources(mapping: dict) -> None:
    assert variable_assign_problem(mapping) is None
    assert parse_variable_assign_mapping(mapping).name == mapping["name"]


def test_rejects_mismatched_literal_types() -> None:
    problem = variable_assign_problem(
        {
            "schema_version": "0.1",
            "name": "flag",
            "value_type": "boolean",
            "source": {"kind": "literal", "value": "true"},
        }
    )
    assert problem is not None
    assert "true/false" in problem.lower()
