"""Unit tests for `graph.v1` compilation: golden plan equality and fail-closed structure checks."""

import json

import pytest

from nexusflow.contracts.graph import GraphPlan, canonical_graph_plan_json
from nexusflow.modules.durable_runtime.graph_preflight import (
    compile_graph_plan,
    compile_release_plan,
    validate_graph_plan_structure,
)
from nexusflow.modules.durable_runtime.preflight import PlanError, compile_plan
from nexusflow.modules.durable_runtime.types import ExecutionPlan, ReleaseBinding
from nexusflow.tests.graph_contracts import loader
from nexusflow.tests.runtime.test_graph_support import SCOPE, binding, compiled, workflow_text

REVIEW = loader.load("inputs.json")["review"]


def invalid_workflow(name: str) -> str:
    return json.dumps(loader.load(f"invalid/{name}.json")["content"]["workflows"][0])


def mutated(change) -> str:
    value = json.loads(workflow_text())
    change(value)
    return json.dumps(value)


def test_compiled_plan_equals_the_golden_plan_and_is_canonical():
    plan = compiled("review")
    golden = loader.load("expected_plan.json")
    assert plan.model_dump(mode="json") == golden
    assert GraphPlan.model_validate_json(canonical_graph_plan_json(plan)) == plan
    assert compiled("review") == plan


def test_approval_outcome_route_project_compiles():
    content = loader.load("valid/approval-outcome-route.json")["content"]
    plan = compile_graph_plan(json.dumps(content["workflows"][0]), binding(), SCOPE, inputs=REVIEW)
    assert plan.runtime_version == "graph.v1"


@pytest.mark.parametrize("name", loader.invalid_names())
def test_every_invalid_fixture_is_rejected(name):
    with pytest.raises(PlanError):
        compile_graph_plan(invalid_workflow(name), binding(), SCOPE, inputs=REVIEW)
    with pytest.raises(PlanError):
        validate_graph_plan_structure(invalid_workflow(name), binding(), SCOPE)


def test_structure_validation_needs_no_business_inputs():
    validate_graph_plan_structure(workflow_text(), binding(), SCOPE)


def test_business_inputs_are_schema_validated():
    with pytest.raises(PlanError):
        compile_graph_plan(workflow_text(), binding(), SCOPE, inputs={"amount": "many"})
    with pytest.raises(PlanError):
        compile_graph_plan(workflow_text(), binding(), SCOPE, inputs={})


@pytest.mark.parametrize(
    "change",
    [
        lambda v: v["edges"].remove(
            next(
                e
                for e in v["edges"]
                if e["target_node_id"] == "join" and e["target_port"] == "branch_2"
            )
        ),
        lambda v: v["edges"].append(
            {
                "source_node_id": "audit",
                "source_port": "out",
                "target_node_id": "approve",
                "target_port": "in",
            }
        ),
        lambda v: next(n for n in v["nodes"] if n["node_id"] == "route")["named_ports"][
            "outputs"
        ].append("extra"),
        lambda v: v.update(error_routes=[{"source_node_id": "fetch", "target_node_id": "stopped"}]),
    ],
)
def test_structural_mutations_are_rejected(change):
    with pytest.raises(PlanError):
        compile_graph_plan(mutated(change), binding(), SCOPE, inputs=REVIEW)


def test_debug_plans_are_dev_only_with_gated_breakpoints():
    plan = compile_graph_plan(
        workflow_text(), binding(), SCOPE, inputs=REVIEW, debug=True, breakpoints=("audit",)
    )
    assert plan.debug and plan.breakpoints == ("audit",)
    with pytest.raises(PlanError):
        compile_graph_plan(workflow_text(), binding(), SCOPE, inputs=REVIEW, breakpoints=("fetch",))
    for structural in ("fork", "join", "start", "done", "missing"):
        with pytest.raises(PlanError):
            compile_graph_plan(
                workflow_text(),
                binding(),
                SCOPE,
                inputs=REVIEW,
                debug=True,
                breakpoints=(structural,),
            )
    uat = type(SCOPE)(organization_id="local-demo", environment_id="uat")
    uat_binding = ReleaseBinding(**{**loader.load("binding.json"), "environment_id": "uat"})
    with pytest.raises(PermissionError):
        compile_graph_plan(workflow_text(), uat_binding, uat, inputs=REVIEW, debug=True)


def test_scope_and_binding_mismatches_are_denied():
    other = type(SCOPE)(organization_id="other", environment_id="dev")
    with pytest.raises(PermissionError):
        compile_graph_plan(workflow_text(), binding(), other, inputs=REVIEW)
    proof_binding = ReleaseBinding("local-demo", "dev", "rel-1", "sha256:" + "a" * 64, "cfg")
    with pytest.raises(PlanError):
        compile_graph_plan(workflow_text(), proof_binding, SCOPE, inputs=REVIEW)


def test_release_plan_routes_only_by_explicit_runtime_version():
    assert isinstance(
        compile_release_plan(workflow_text(), binding(), SCOPE, inputs=REVIEW), GraphPlan
    )
    proof = json.loads(
        (loader.FIXTURES.parent / "purchasing.workflow.json").read_text(encoding="utf-8")
    )
    proof_binding = ReleaseBinding("local-demo", "dev", "rel-1", "sha256:" + "a" * 64, "cfg")
    routed = compile_release_plan(json.dumps(proof), proof_binding, SCOPE)
    assert isinstance(routed, ExecutionPlan)
    assert routed == compile_plan(json.dumps(proof), proof_binding, SCOPE)


def test_proof_compiler_still_rejects_graph_only_features():
    with pytest.raises(PlanError):
        compile_plan(workflow_text(), binding(), SCOPE, inputs=REVIEW)
