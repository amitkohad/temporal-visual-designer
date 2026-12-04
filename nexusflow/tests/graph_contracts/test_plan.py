"""`graph.v1` plan format, canonical bytes and consistency rules."""

import json

import pytest
from pydantic import ValidationError

from nexusflow.contracts.graph import (
    GRAPH_MAX_PLAN_BYTES,
    GraphPlan,
    canonical_graph_plan_json,
    graph_plan_digest,
    workflow_definition_digest,
)
from nexusflow.contracts.models import WorkflowDefinition

from . import loader
from .conformance import canonical

PLAN_DIGEST = "sha256:0cc2a75ba2f8d6d420ac6bc772681d6c4379e1f8bef7a295491d0242ef2d1d8d"


def parsed() -> GraphPlan:
    return GraphPlan.model_validate_json(loader.read_text("expected_plan.json"))


def mutated(**changes) -> str:
    value = loader.load("expected_plan.json")
    value.update(changes)
    return json.dumps(value)


def step(value: dict, node_id: str) -> dict:
    return next(item for item in value["steps"] if item["node_id"] == node_id)


def test_expected_plan_is_canonical_and_round_trips():
    plan = parsed()
    assert canonical_graph_plan_json(plan) == canonical(loader.load("expected_plan.json"))
    assert GraphPlan.model_validate_json(canonical_graph_plan_json(plan)) == plan
    assert graph_plan_digest(plan) == PLAN_DIGEST


def test_definition_digest_uses_the_proof_v1_rule():
    workflow = WorkflowDefinition.model_validate_json(loader.read_text("workflow.json"))
    assert parsed().definition_digest == workflow_definition_digest(workflow)


def test_plan_shape_is_the_frozen_one():
    plan = parsed()
    assert [step.node_id for step in plan.steps] == sorted(step.node_id for step in plan.steps)
    assert plan.start_node_id == "start" and plan.runtime_version == "graph.v1"
    fork = next(step for step in plan.steps if step.kind == "parallel")
    join = next(step for step in plan.steps if step.kind == "join")
    assert fork.fork is not None and join.join is not None
    assert join.join.branch_ids == tuple(branch.branch_id for branch in fork.fork.branches)
    assert [route.port for route in next(s for s in plan.steps if s.kind == "decision").routes] == [
        "auto",
        "hold",
        "review",
    ]


@pytest.mark.parametrize(
    "mutation",
    [
        lambda v: v.update(steps=list(reversed(v["steps"]))),
        lambda v: v["binding"].update(runtime_version="proof.v1"),
        lambda v: v.update(runtime_version="proof.v1"),
        lambda v: v.update(start_node_id="fetch"),
        lambda v: v.update(breakpoints=["start"]),
        lambda v: v.update(breakpoints=["fetch"]),
        lambda v: step(v, "fork")["fork"]["branches"].pop(),
        lambda v: step(v, "join")["join"].update(branch_ids=["fork.branch_2", "fork.branch_1"]),
        lambda v: step(v, "approve").update(branch_path=["fork.nope"]),
        lambda v: step(v, "fetch").update(activity_ref=None),
        lambda v: step(v, "fetch")["activity_ref"].update(activity_id="other"),
        lambda v: step(v, "route").update(routes=step(v, "route")["routes"][:2]),
        lambda v: step(v, "done").update(routes=step(v, "start")["routes"]),
        lambda v: step(v, "start")["routes"][0].update(target_node_id="missing"),
        lambda v: step(v, "approve").update(branch_path=["a", "b"]),
        lambda v: v.update(unexpected=True),
    ],
)
def test_inconsistent_plans_are_rejected(mutation):
    value = loader.load("expected_plan.json")
    mutation(value)
    with pytest.raises(ValidationError):
        GraphPlan.model_validate_json(json.dumps(value))


def test_debug_requires_dev_and_gated_breakpoints():
    value = loader.load("expected_plan.json")
    value.update(debug=True, breakpoints=["approve", "fetch"])
    plan = GraphPlan.model_validate_json(json.dumps(value))
    assert plan.debug and plan.breakpoints == ("approve", "fetch")
    value["binding"]["environment_id"] = "prod"
    with pytest.raises(ValidationError):
        GraphPlan.model_validate_json(json.dumps(value))


def test_oversized_plan_json_is_rejected():
    value = loader.load("expected_plan.json")
    value["input_json"] = json.dumps({"x": "a" * 65000})
    plan = GraphPlan.model_validate_json(json.dumps(value))
    big = plan.model_copy(update={"input_json": plan.input_json * 6})
    assert len(canonical_graph_plan_json(plan)) < GRAPH_MAX_PLAN_BYTES
    with pytest.raises(ValueError):
        canonical_graph_plan_json(big)
