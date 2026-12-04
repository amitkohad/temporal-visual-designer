"""Debug additions: new event kinds, serialized-frontier semantics, route inspection."""

import json
from collections import defaultdict

import pytest
from pydantic import ValidationError

from nexusflow.contracts.graph import (
    GRAPH_DEBUG_ADDED_EVENT_KINDS,
    GRAPH_GATED_KINDS,
    DecisionRouteInspection,
    GraphDebugEventKind,
    GraphDebugEvents,
    GraphDebugFrontier,
    command_node_id,
    serialized_frontier,
)
from nexusflow.modules.designer_debugger.event_types import DebugEvents
from nexusflow.modules.designer_debugger.output_types import DebugOutputInspection
from nexusflow.modules.durable_runtime.types import DebugEventKind, DebugEventState

from . import loader

EVENTS = loader.load("expected_debug_events.json")
API = loader.load("api_responses.json")
PLAN = loader.load("expected_plan.json")


def test_graph_event_kinds_are_a_superset_of_the_proof_kinds():
    from typing import get_args

    assert set(get_args(DebugEventKind)) < set(get_args(GraphDebugEventKind))
    assert set(get_args(GraphDebugEventKind)) - set(get_args(DebugEventKind)) == set(
        GRAPH_DEBUG_ADDED_EVENT_KINDS
    )
    from nexusflow.contracts.graph import GraphDebugEventState

    assert set(get_args(GraphDebugEventState)) == set(get_args(DebugEventState))


def test_event_pages_parse_and_proof_pages_still_reject_graph_kinds():
    for key in ("debug_events_page_1", "debug_events_page_2"):
        page = API[key]
        parsed = GraphDebugEvents.model_validate_json(json.dumps(page))
        assert len(parsed.events) <= 25
    sequences = [
        e["sequence"]
        for key in ("debug_events_page_1", "debug_events_page_2")
        for e in API[key]["events"]
    ]
    assert (
        sequences == list(range(1, len(sequences) + 1)) == [e["sequence"] for e in EVENTS["events"]]
    )
    with pytest.raises(ValidationError):
        DebugEvents.model_validate_json(json.dumps(API["debug_events_page_1"]))
    proof_page = {
        **API["debug_events_page_1"],
        "events": [
            {
                k: v
                for k, v in e.items()
                if k in {"sequence", "kind", "node_id", "state", "revision"}
            }
            for e in API["debug_events_page_1"]["events"]
            if e["kind"] in set(DebugEventKind.__args__)  # type: ignore[attr-defined]
        ],
    }
    DebugEvents.model_validate_json(json.dumps(proof_page))


def test_stream_obeys_serialized_stepping_rules():
    events = EVENTS["events"]
    kinds = [e["kind"] for e in events]
    assert kinds[-1] == "completed" and events[-1]["node_id"] is None
    assert [e["revision"] for e in events] == sorted(e["revision"] for e in events)
    gated = {s["node_id"] for s in PLAN["steps"] if s["kind"] in GRAPH_GATED_KINDS}
    pauses = [e["node_id"] for e in events if e["kind"] == "paused"]
    assert pauses == ["fetch", "route", "approve", "audit"]
    assert set(pauses) <= gated
    by_node = defaultdict(list)
    for event in events:
        by_node[event["node_id"]].append(event["kind"])
    assert by_node["route"].count("decision_routed") == 1
    assert by_node["fork"] == ["step_started", "fork_started", "step_completed"]
    assert by_node["join"] == ["step_started", "join_completed", "step_completed"]
    routed = next(e for e in events if e["kind"] == "decision_routed")
    assert routed["port"] == "review"
    assert all(e["port"] is None for e in events if e["kind"] != "decision_routed")
    # Branches are stepped one at a time in node-id order: approve before audit.
    assert [n for n in pauses if n in {"approve", "audit"}] == ["approve", "audit"]
    first_audit = next(i for i, e in enumerate(events) if e["node_id"] == "audit")
    waiting = next(
        i for i, e in enumerate(events) if e["kind"] == "waiting" and e["node_id"] == "approve"
    )
    assert waiting < first_audit


def test_frontier_checkpoints_follow_the_documented_rule():
    for sequence, value in EVENTS["frontier_at_pause"].items():
        parsed = GraphDebugFrontier.model_validate_json(json.dumps(value))
        assert EVENTS["events"][int(sequence) - 1]["kind"] == "paused"
        assert EVENTS["events"][int(sequence) - 1]["node_id"] == parsed.next_node_id
    assert API["debug_status"]["frontier"] == EVENTS["frontier_at_pause"]["20"]
    assert API["debug_status"]["snapshot"]["node_id"] == "audit"


def test_frontier_helpers():
    assert serialized_frontier(["audit", "approve", "audit"]) == ("approve", "audit")
    assert command_node_id(["audit", "approve"], ["x"]) == "approve"
    assert command_node_id([], ["b", "a"]) == "a"
    assert command_node_id([], []) == ""


@pytest.mark.parametrize(
    "value",
    [
        {
            "order": "node_id_ascending",
            "next_node_id": "audit",
            "queued": ["audit", "approve"],
            "in_flight": [],
        },
        {
            "order": "node_id_ascending",
            "next_node_id": "audit",
            "queued": ["approve"],
            "in_flight": [],
        },
        {"order": "arrival", "next_node_id": "", "queued": [], "in_flight": []},
        {"order": "node_id_ascending", "next_node_id": "", "queued": ["a"] * 2, "in_flight": []},
    ],
)
def test_invalid_frontiers_are_rejected(value):
    with pytest.raises(ValidationError):
        GraphDebugFrontier.model_validate_json(json.dumps(value))


def test_inspection_samples():
    DecisionRouteInspection.model_validate_json(json.dumps(API["route_inspection"]))
    DebugOutputInspection.model_validate_json(json.dumps(API["step_output_fetch"]))
    default = {**API["route_inspection"], "port": "auto", "rule_index": None}
    assert DecisionRouteInspection.model_validate_json(json.dumps(default)).rule_index is None
