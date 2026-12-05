"""Authoring helpers for workflow Variables (`set_data`) assign mappings.

Schema-typed declarations with literal or prior-source values. Secrets are
rejected at authoring time so they never land in executable history payloads.
Runtime execution of `set_data` remains out of scope (proof.v1 and graph.v1 both
reject the kind today); this module only validates the authoring envelope.
"""

from __future__ import annotations

import re
from typing import Any, Literal

from pydantic import Field, field_validator

from nexusflow.contracts.models import Contract, Identifier

VARIABLE_SCHEMA_VERSION: Literal["0.1"] = "0.1"
VARIABLE_VALUE_TYPES: tuple[str, ...] = ("string", "number", "integer", "boolean")
SECRET_NAME = re.compile(
    r"(secret|password|passwd|token|credential|api[_-]?key)",
    re.IGNORECASE,
)
JSON_POINTER = re.compile(r"^(/([^/~]|~[01])*)*$")


class VariableLiteralSource(Contract):
    kind: Literal["literal"]
    value: str | int | float | bool


class VariableInputSource(Contract):
    kind: Literal["input"]
    path: str = Field(max_length=2048, pattern=r"^(/.*)?$")


class VariableStepSource(Contract):
    kind: Literal["step"]
    node_id: Identifier
    path: str = Field(max_length=2048, pattern=r"^(/.*)?$")


VariableSource = VariableLiteralSource | VariableInputSource | VariableStepSource


class VariableAssignMapping(Contract):
    """Wire `input_mapping` for a `set_data` Variables assign step."""

    schema_version: Literal["0.1"]
    name: Identifier
    value_type: Literal["string", "number", "integer", "boolean"]
    source: VariableSource

    @field_validator("name")
    @classmethod
    def reject_secret_names(cls, value: str) -> str:
        if SECRET_NAME.search(value):
            raise ValueError("Variable names must not look like secrets")
        return value


def default_variable_assign_mapping(
    *,
    name: str = "status",
    value_type: Literal["string", "number", "integer", "boolean"] = "string",
    literal: str | int | float | bool = "",
) -> dict[str, Any]:
    """Canonical default assign payload for Designer inserts."""
    return VariableAssignMapping.model_validate(
        {
            "schema_version": VARIABLE_SCHEMA_VERSION,
            "name": name,
            "value_type": value_type,
            "source": {"kind": "literal", "value": literal},
        }
    ).model_dump(mode="json")


def parse_variable_assign_mapping(mapping: object) -> VariableAssignMapping:
    """Parse and validate a `set_data` input_mapping; raises ValueError on secrets/shape."""
    if not isinstance(mapping, dict):
        raise ValueError("Variables assign mapping must be an object")
    return VariableAssignMapping.model_validate(mapping)


def variable_assign_problem(mapping: object) -> str | None:
    """Return a business-facing problem string, or None when the mapping is valid."""
    try:
        parsed = parse_variable_assign_mapping(mapping)
    except Exception as exc:  # noqa: BLE001 — surface pydantic/shape errors as copy
        message = str(exc).strip() or "Invalid Variables assign mapping"
        if "secret" in message.lower():
            return (
                "Variable names must not look like secrets (no password/token/credential fields)."
            )
        return "Invalid Variables assign mapping (schema-typed name + literal/input/step source)."
    if parsed.source.kind == "literal":
        if parsed.value_type == "string" and not isinstance(parsed.source.value, str):
            return "String variables require a string literal."
        if parsed.value_type == "boolean" and not isinstance(parsed.source.value, bool):
            return "Boolean variables require a true/false literal."
        if parsed.value_type == "integer" and (
            isinstance(parsed.source.value, bool) or not isinstance(parsed.source.value, int)
        ):
            return "Integer variables require an integer literal."
        if parsed.value_type == "number" and (
            isinstance(parsed.source.value, bool)
            or not isinstance(parsed.source.value, (int, float))
        ):
            return "Number variables require a numeric literal."
    return None
