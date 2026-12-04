"""Payload-free progress tracking against the golden trace fixtures."""

import pytest

from nexusflow.contracts.graph import PROGRESS_MAX_BYTES, ExecutionProgress
from nexusflow.modules.durable_runtime.graph_progress import (
    GraphTopology,
    ProgressTracker,
    encode_progress,
    pending_progress,
    unreadable_progress,
)
from nexusflow.tests.graph_contracts import loader
from nexusflow.tests.runtime.test_graph_support import compiled

SCENARIOS = {item["scenario_id"]: item for item in loader.load("expected_trace.json")["scenarios"]}
EXECUTION = "nf-11111111111111111111111111111111"


def test_auto_route_skips_untaken_nodes_in_golden_order():
    plan = compiled("auto")
    tracker = ProgressTracker(plan, EXECUTION)
    for node in ("start", "fetch"):
        tracker.running(node)
        tracker.completed(node)
    tracker.running("route")
    tracker.completed("route", "auto")
    tracker.skip_untaken("route", "auto")
    for node in ("stopped",):
        tracker.running(node)
        tracker.completed(node)
    tracker.finish("completed")
    assert tracker.trace == SCENARIOS["auto-route"]["entries"]
    golden = SCENARIOS["auto-route"]["final_progress"]
    assert tracker.progress().model_dump(mode="json") == golden


def test_illegal_transitions_are_ignored_and_do_not_change_revision():
    tracker = ProgressTracker(compiled("review"), EXECUTION)
    tracker.completed("start")
    tracker.waiting_approval("start")
    assert tracker.revision == 0
    tracker.running("start")
    tracker.running("start")
    assert tracker.revision == 1


def test_failure_cancels_live_nodes_before_marking_the_rest_run_failed():
    tracker = ProgressTracker(compiled("review"), EXECUTION)
    for node in ("start", "fetch", "route"):
        tracker.running(node)
    tracker.completed("route", "review")
    tracker.skip_untaken("route", "review")
    tracker.running("fork")
    tracker.running("approve")
    tracker.waiting_approval("approve")
    tracker.running("audit")
    tracker.failed("audit")
    tracker.finish("failed")
    states = {node.node_id: (node.state, node.skip_reason) for node in tracker.progress().nodes}
    assert states["audit"] == ("failed", None)
    assert states["approve"] == ("skipped", "branch_cancelled")
    assert states["join"] == ("skipped", "run_failed")
    assert tracker.trace[-1] == {"kind": "run", "run_state": "failed", "seq": tracker.revision}


def test_run_state_is_waiting_only_when_every_live_node_waits():
    tracker = ProgressTracker(compiled("review"), EXECUTION)
    tracker.running("approve")
    tracker.waiting_approval("approve")
    assert tracker.progress().run_state == "waiting_approval"
    tracker.running("audit")
    assert tracker.progress().run_state == "running"


def test_finish_is_idempotent():
    tracker = ProgressTracker(compiled("review"), EXECUTION)
    tracker.finish("failed")
    revision = tracker.revision
    tracker.finish("completed")
    assert tracker.revision == revision and tracker.progress().run_state == "failed"


def test_external_events_count_as_revisions():
    tracker = ProgressTracker(compiled("review"), EXECUTION)
    tracker.external("approval_decided", "approve", outcome="approved")
    assert tracker.revision == 1 and tracker.trace[0]["event"] == "approval_decided"


def test_topology_reports_untaken_nodes_sorted():
    topology = GraphTopology(compiled("review"))
    assert topology.untaken("route", "auto") == ("approve", "audit", "done", "fork", "join")
    assert topology.untaken("route", "review") == ("stopped",)


def test_unstarted_and_unreadable_projections_are_valid_and_payload_free():
    plan = compiled("review")
    pending = pending_progress(plan, EXECUTION)
    assert pending.run_state == "dispatch_pending" and pending.revision == 0
    assert {node.state for node in pending.nodes} == {"pending"}
    gone = unreadable_progress(plan, EXECUTION, "cancelled")
    assert gone.run_state == "cancelled"
    for value in (pending, gone):
        text = encode_progress(value)
        assert len(text.encode()) < PROGRESS_MAX_BYTES
        assert ExecutionProgress.model_validate_json(text) == value
        assert "amount" not in text and "2500" not in text


def test_oversized_progress_is_refused():
    progress = pending_progress(compiled("review"), EXECUTION)
    big = progress.model_copy(update={"nodes": progress.nodes * 400})
    with pytest.raises(Exception):  # noqa: B017
        encode_progress(big)
