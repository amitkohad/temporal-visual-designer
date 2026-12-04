"""Transition trace, payload-free progress route and decision/parallel semantics."""

import json

import pytest
from pydantic import ValidationError

from nexusflow.contracts.graph import (
    PROGRESS_MAX_BYTES,
    PROGRESS_ROUTE,
    DecisionConfig,
    ExecutionProgress,
)

from . import loader
from .conformance import fold_trace

NODE_IDS = sorted(node["node_id"] for node in loader.load("workflow.json")["nodes"])
BRANCHES = {"approve": ["fork.branch_1"], "audit": ["fork.branch_2"]}
TRACE = loader.load("expected_trace.json")
SCENARIOS = {item["scenario_id"]: item for item in TRACE["scenarios"]}
TERMINAL = {"end"}


def test_scenarios_cover_the_required_paths():
    assert set(SCENARIOS) == {"review-approved", "auto-route", "review-rejected", "audit-fails"}
    assert [e["seq"] for e in SCENARIOS["auto-route"]["entries"]] == list(
        range(1, len(SCENARIOS["auto-route"]["entries"]) + 1)
    )


@pytest.mark.parametrize("scenario_id", sorted(SCENARIOS))
def test_final_progress_matches_an_independent_fold(scenario_id):
    scenario = SCENARIOS[scenario_id]
    nodes, run_state = fold_trace(scenario["entries"], NODE_IDS, BRANCHES)
    assert scenario["final_progress"]["nodes"] == nodes
    assert scenario["final_progress"]["run_state"] == run_state
    progress = ExecutionProgress.model_validate_json(json.dumps(scenario["final_progress"]))
    assert [node.node_id for node in progress.nodes] == NODE_IDS
    assert progress.revision == len(scenario["entries"])


def test_trace_states_are_legal_transitions():
    allowed = {
        "pending": {"running", "skipped"},
        "running": {"completed", "failed", "waiting_approval", "skipped"},
        "waiting_approval": {"completed", "failed", "skipped"},
    }
    for scenario in SCENARIOS.values():
        current = {node_id: "pending" for node_id in NODE_IDS}
        for entry in scenario["entries"]:
            if entry["kind"] != "state":
                continue
            before, after = current[entry["node_id"]], entry["state"]
            assert after in allowed[before], (scenario["scenario_id"], entry)
            current[entry["node_id"]] = after
        assert all(state in {"completed", "failed", "skipped"} for state in current.values()) or (
            scenario["scenario_id"] == "auto-route"
        )


def test_partial_order_holds_in_every_scenario():
    for scenario in SCENARIOS.values():
        position = {}
        for number, entry in enumerate(scenario["entries"]):
            if entry["kind"] == "state":
                position[(entry["node_id"], entry["state"])] = number
        for before, after in TRACE["partial_order"]:
            if (after, "running") in position:
                assert position[(before, "completed")] < position[(after, "running")]


def test_decision_takes_first_matching_rule_else_default():
    routes = {
        key: next(
            entry["route_port"]
            for entry in value["entries"]
            if entry.get("node_id") == "route" and entry.get("route_port")
        )
        for key, value in SCENARIOS.items()
    }
    assert routes == {
        "review-approved": "review",
        "auto-route": "auto",
        "review-rejected": "review",
        "audit-fails": "review",
    }
    config = DecisionConfig.model_validate_json(
        json.dumps(
            next(n for n in loader.load("workflow.json")["nodes"] if n["node_id"] == "route")[
                "input_mapping"
            ]
        )
    )
    assert [rule.port for rule in config.rules] == ["hold", "review"]
    assert config.default_port == "auto"


def test_first_failing_branch_cancels_siblings_and_fails_the_run():
    entries = SCENARIOS["audit-fails"]["entries"]
    states = {e["node_id"]: e for e in entries if e["kind"] == "state" and e["state"] != "running"}
    assert states["audit"]["state"] == "failed"
    assert states["approve"] == {
        "kind": "state",
        "node_id": "approve",
        "state": "skipped",
        "skip_reason": "branch_cancelled",
        "seq": states["approve"]["seq"],
    }
    assert states["join"]["skip_reason"] == "run_failed"
    assert entries[-1] == {"kind": "run", "run_state": "failed", "seq": len(entries)}


def test_rejected_approval_fails_the_run_without_cancelling_the_completed_branch():
    final = {n["node_id"]: n for n in SCENARIOS["review-rejected"]["final_progress"]["nodes"]}
    assert final["approve"]["state"] == "failed" and final["audit"]["state"] == "completed"


def test_progress_samples_are_payload_free_and_bounded():
    samples = loader.load("api_responses.json")["progress"]
    assert set(samples) == {"running", "waiting_approval", "completed", "failed"}
    for sample in samples.values():
        ExecutionProgress.model_validate_json(json.dumps(sample))
        assert len(json.dumps(sample)) < PROGRESS_MAX_BYTES
        assert set(sample) == {
            "execution_id",
            "release_id",
            "definition_digest",
            "runtime_version",
            "run_state",
            "revision",
            "nodes",
        }
    assert samples["waiting_approval"]["run_state"] == "waiting_approval"
    assert "{execution_id}" in PROGRESS_ROUTE


@pytest.mark.parametrize(
    "mutation",
    [
        lambda v: v["nodes"].reverse(),
        lambda v: v["nodes"][0].update(skip_reason="run_failed"),
        lambda v: v["nodes"][0].update(route_port="out", state="pending"),
        lambda v: v["nodes"][0].update(payload={"amount": 1}),
        lambda v: v.update(output={"x": 1}),
        lambda v: v.update(run_state="paused"),
    ],
)
def test_progress_rejects_payloads_and_inconsistent_states(mutation):
    value = json.loads(json.dumps(SCENARIOS["review-approved"]["final_progress"]))
    mutation(value)
    with pytest.raises(ValidationError):
        ExecutionProgress.model_validate_json(json.dumps(value))
