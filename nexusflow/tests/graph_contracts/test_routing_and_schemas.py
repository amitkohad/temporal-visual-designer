"""Runtime-version routing inventory, error vocabulary and exported wire schemas."""

import json
import re

from jsonschema import Draft202012Validator

from nexusflow.contracts.export import export_graph_schemas
from nexusflow.contracts.graph import (
    GRAPH_COMPILER_NAMES,
    GRAPH_CONTRACTS,
    GRAPH_ISSUE_CODES,
    GRAPH_NODE_KINDS,
    GRAPH_PREFLIGHT_MODULE,
    GRAPH_REJECTED_KINDS,
    PROOF_V1_ROUTING_SITES,
    GraphPlanCompiler,
)
from nexusflow.contracts.models import Node

from . import loader

PACKAGE = loader.FIXTURES.parents[2]
PROOF_LITERAL = re.compile(r"proof\.v1|NexusFlowProofV1|ProofWorkflow")
LITERAL_ALLOWANCE = {"contracts/graph.py"}


def test_proof_routing_inventory_matches_the_source_tree():
    found = {
        path.relative_to(PACKAGE).as_posix()
        for path in PACKAGE.rglob("*.py")
        if "tests" not in path.relative_to(PACKAGE).parts
        and PROOF_LITERAL.search(path.read_text(encoding="utf-8"))
    } - LITERAL_ALLOWANCE
    assert found == set(PROOF_V1_ROUTING_SITES)


def test_graph_node_kinds_and_rejected_kinds_partition_the_wire_kinds():
    wire = set(Node.model_fields["kind"].annotation.__args__)  # type: ignore[union-attr]
    assert set(GRAPH_NODE_KINDS) | set(GRAPH_REJECTED_KINDS) == wire
    assert not set(GRAPH_NODE_KINDS) & set(GRAPH_REJECTED_KINDS)


def test_error_vocabulary_is_closed_and_unique():
    assert len(GRAPH_ISSUE_CODES) == len(set(GRAPH_ISSUE_CODES))
    assert all(re.fullmatch(r"[a-z_]+", code) for code in GRAPH_ISSUE_CODES)


def test_compiler_names_are_declared_but_not_yet_implemented():
    assert GRAPH_PREFLIGHT_MODULE == "nexusflow.modules.durable_runtime.graph_preflight"
    assert GRAPH_COMPILER_NAMES == (
        "compile_graph_plan",
        "validate_graph_plan_structure",
        "compile_release_plan",
    )
    assert GraphPlanCompiler.__call__ is not None


def test_exported_schemas_are_valid_and_accept_the_golden_payloads(tmp_path):
    export_graph_schemas(tmp_path)
    assert {path.name for path in tmp_path.iterdir()} == {
        f"{name}.schema.json" for name in GRAPH_CONTRACTS
    }
    samples = {
        "graph-plan": loader.load("expected_plan.json"),
        "graph-execution-progress": loader.load("api_responses.json")["progress"]["completed"],
        "graph-debug-events": loader.load("api_responses.json")["debug_events_page_1"],
        "graph-debug-frontier": loader.load("api_responses.json")["debug_status"]["frontier"],
        "graph-decision-route-inspection": loader.load("api_responses.json")["route_inspection"],
        "graph-node-decision": next(
            n for n in loader.load("workflow.json")["nodes"] if n["node_id"] == "route"
        )["input_mapping"],
        "graph-node-http": next(
            n for n in loader.load("workflow.json")["nodes"] if n["node_id"] == "fetch"
        )["input_mapping"],
        "graph-node-approval": next(
            n for n in loader.load("workflow.json")["nodes"] if n["node_id"] == "approve"
        )["input_mapping"],
    }
    assert set(samples) == set(GRAPH_CONTRACTS)
    for name, sample in samples.items():
        schema = json.loads((tmp_path / f"{name}.schema.json").read_text())
        Draft202012Validator.check_schema(schema)
        assert schema["$id"].endswith(f"graph.v1:{name}")
        Draft202012Validator(schema).validate(sample)
