"""Closed-subset decision semantics for `graph.v1` (first match wins, missing/typed mismatch is false)."""

import json

import pytest

from nexusflow.contracts.graph import Condition, DecisionConfig
from nexusflow.modules.durable_runtime.graph_decisions import (
    condition_holds,
    resolve_pointer,
    route_decision,
)


def condition(left: dict, op: str, right) -> Condition:
    return Condition.model_validate_json(json.dumps({"left": left, "op": op, "right": right}))


def amount(pointer: str = "/amount") -> dict:
    return {"kind": "input", "pointer": pointer}


def holds(cond: Condition, document=None, statuses=None, outcomes=None) -> bool:
    return condition_holds(cond, document or {}, statuses or {}, outcomes or {})


@pytest.mark.parametrize(
    ("op", "right", "value", "expected"),
    [
        ("eq", 5, 5, True),
        ("eq", 5, 5.0, True),
        ("eq", 5, "5", False),
        ("eq", True, 1, False),
        ("eq", 1, True, False),
        ("ne", 5, 6, True),
        ("ne", 5, 5, False),
        ("ne", 5, "other", False),
        ("gt", 5, 6, True),
        ("gt", 5, 5, False),
        ("gte", 5, 5, True),
        ("lt", 5, 4, True),
        ("lte", 5, 5, True),
        ("lte", 5, 6, False),
        ("gt", 5, True, False),
        ("in", [1, 2, 3], 2, True),
        ("in", [1, 2, 3], "2", False),
        ("in", [True], 1, False),
        ("in", ["a", "b"], "b", True),
    ],
)
def test_operator_table(op, right, value, expected):
    assert holds(condition(amount(), op, right), {"amount": value}) is expected


@pytest.mark.parametrize("op", ["eq", "ne", "gt", "gte", "lt", "lte"])
def test_missing_pointer_is_false_for_every_operator(op):
    assert holds(condition(amount(), op, 1), {}) is False
    assert holds(condition(amount("/a/b"), op, 1), {"a": 1}) is False


def test_in_with_missing_pointer_is_false():
    assert holds(condition(amount(), "in", [1]), {}) is False


@pytest.mark.parametrize("value", [None, [1], {"x": 1}])
def test_non_scalar_values_never_match(value):
    for op in ("eq", "ne"):
        assert holds(condition(amount(), op, 1), {"amount": value}) is False


def test_pointer_lookup_is_object_only_and_unescapes():
    document = {"a/b": {"c~d": 7}, "list": [1, 2]}
    assert resolve_pointer(document, "/a~1b/c~0d") == 7
    assert resolve_pointer(document, "/list/0") is resolve_pointer(document, "/absent")
    assert holds(condition(amount("/a~1b/c~0d"), "eq", 7), document)


def test_status_code_and_approval_operands():
    status = {"kind": "status_code", "node_id": "fetch"}
    assert holds(condition(status, "eq", 200), statuses={"fetch": 200})
    assert not holds(condition(status, "eq", 200), statuses={})
    outcome = {"kind": "approval_outcome", "node_id": "approve"}
    assert holds(condition(outcome, "eq", "rejected"), outcomes={"approve": "rejected"})
    assert not holds(condition(outcome, "ne", "rejected"), outcomes={})


def config() -> DecisionConfig:
    rules = [
        {"port": "hold", "when": {"left": amount(), "op": "gt", "right": 1000}},
        {"port": "review", "when": {"left": amount(), "op": "gt", "right": 100}},
    ]
    return DecisionConfig.model_validate_json(json.dumps({"rules": rules, "default_port": "auto"}))


@pytest.mark.parametrize(
    ("value", "expected"),
    [(5000, ("hold", 0)), (500, ("review", 1)), (50, ("auto", None)), ("many", ("auto", None))],
)
def test_first_matching_rule_wins_and_default_is_last(value, expected):
    assert route_decision(config(), {"amount": value}, {}, {}) == expected
