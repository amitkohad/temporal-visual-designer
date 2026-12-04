"""Pure, deterministic evaluation of the closed `graph.v1` decision-rule subset (ADR 0073 s4).

No expressions, scripting or I/O: ordered rules, first match wins, mandatory default port. A
missing pointer, a non-object path step or a type mismatch makes a condition false for every
operator, including `ne`. Safe to import inside Temporal workflows.
"""

from collections.abc import Mapping

from pydantic import JsonValue

from nexusflow.contracts.graph import (
    ApprovalOutcomeOperand,
    Condition,
    DecisionConfig,
    InputOperand,
    StatusCodeOperand,
)

_MISSING = object()


def _kind(value: object) -> str | None:
    if isinstance(value, bool):
        return "bool"
    if isinstance(value, int | float):
        return "number"
    if isinstance(value, str):
        return "string"
    return None


def resolve_pointer(document: Mapping[str, JsonValue], pointer: str) -> object:
    """Object-only RFC 6901 lookup; arrays and scalars on the path yield `_MISSING`."""
    current: object = document
    for raw in pointer[1:].split("/"):
        if not isinstance(current, dict):
            return _MISSING
        key = raw.replace("~1", "/").replace("~0", "~")
        if key not in current:
            return _MISSING
        current = current[key]
    return current


def _operand(
    condition: Condition,
    workflow_input: Mapping[str, JsonValue],
    status_codes: Mapping[str, int],
    approval_outcomes: Mapping[str, str],
) -> object:
    left = condition.left
    if isinstance(left, InputOperand):
        return resolve_pointer(workflow_input, left.pointer)
    if isinstance(left, StatusCodeOperand):
        return status_codes.get(left.node_id, _MISSING)
    if isinstance(left, ApprovalOutcomeOperand):
        return approval_outcomes.get(left.node_id, _MISSING)
    return _MISSING


def _equal(left: object, right: object) -> bool:
    kind = _kind(left)
    return kind is not None and kind == _kind(right) and left == right


def condition_holds(
    condition: Condition,
    workflow_input: Mapping[str, JsonValue],
    status_codes: Mapping[str, int],
    approval_outcomes: Mapping[str, str],
) -> bool:
    left = _operand(condition, workflow_input, status_codes, approval_outcomes)
    if left is _MISSING or _kind(left) is None:
        return False
    right = condition.right
    if condition.op == "in":
        assert isinstance(right, tuple)
        return any(_equal(left, item) for item in right)
    assert not isinstance(right, tuple)
    if condition.op == "eq":
        return _equal(left, right)
    if _kind(left) != _kind(right):
        return False
    if condition.op == "ne":
        return left != right
    if _kind(left) != "number":
        return False
    assert isinstance(left, int | float) and isinstance(right, int | float)
    if condition.op == "gt":
        return left > right
    if condition.op == "gte":
        return left >= right
    if condition.op == "lt":
        return left < right
    return left <= right


def route_decision(
    config: DecisionConfig,
    workflow_input: Mapping[str, JsonValue],
    status_codes: Mapping[str, int],
    approval_outcomes: Mapping[str, str],
) -> tuple[str, int | None]:
    """Return `(port, rule_index)`; `rule_index` is `None` for the default port."""
    for index, rule in enumerate(config.rules):
        if condition_holds(rule.when, workflow_input, status_codes, approval_outcomes):
            return rule.port, index
    return config.default_port, None
