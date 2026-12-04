"""Real-Temporal acceptance of the `graph.v1` interpreter (RT-T02a, RT-T03q/r, RT-T04l).

Activities run behind the trusted fake mock-mode port, the SQLite task service and the real
completion journal. Browser, signed HTTP and production-provider acceptance are out of scope.
"""

import asyncio
import json
import os
import shutil
from datetime import timedelta

import pytest
import pytest_asyncio
from temporalio.client import WorkflowFailureError, WorkflowUpdateFailedError
from temporalio.testing import WorkflowEnvironment
from temporalio.worker import Replayer

from nexusflow.contracts.graph import ExecutionProgress
from nexusflow.modules.durable_runtime.graph_progress_reader import GraphProgressReader
from nexusflow.modules.durable_runtime.graph_workflow import TRACE_QUERY, GraphWorkflow
from nexusflow.modules.durable_runtime.types import DebugCommand
from nexusflow.tests.graph_contracts import loader
from nexusflow.tests.runtime.test_graph_support import (
    SCOPE,
    FakeMockPort,
    compiled,
    make_rig,
    states,
    wait_for,
)

pytestmark = [pytest.mark.integration, pytest.mark.asyncio(loop_scope="module")]


@pytest_asyncio.fixture(scope="module", loop_scope="module")
async def graph_env():
    executable = os.environ.get("NEXUSFLOW_TEMPORAL_CLI") or shutil.which("temporal")
    async with await WorkflowEnvironment.start_local(
        dev_server_existing_path=executable, ui=False
    ) as env:
        yield env


SCENARIOS = {item["scenario_id"]: item for item in loader.load("expected_trace.json")["scenarios"]}
PARTIAL_ORDER = loader.load("expected_trace.json")["partial_order"]


def shape(entries: list[dict]) -> list[str]:
    return sorted(
        json.dumps({k: v for k, v in e.items() if k != "seq"}, sort_keys=True) for e in entries
    )


def assert_matches_golden(progress: ExecutionProgress, scenario_id: str) -> None:
    golden = SCENARIOS[scenario_id]["final_progress"]
    actual = progress.model_dump(mode="json")
    for key in ("definition_digest", "release_id", "runtime_version", "run_state", "revision"):
        assert actual[key] == golden[key], key
    assert actual["nodes"] == golden["nodes"]


def assert_partial_order(entries: list[dict]) -> None:
    def index(node_id: str, state: str) -> int:
        return next(
            i
            for i, e in enumerate(entries)
            if e["kind"] == "state" and e["node_id"] == node_id and e["state"] == state
        )

    for before, after in PARTIAL_ORDER:
        done = next(
            (
                i
                for i, e in enumerate(entries)
                if e["kind"] == "state"
                and e["node_id"] == before
                and e["state"] in {"completed", "skipped"}
            ),
            None,
        )
        started = next(
            (
                i
                for i, e in enumerate(entries)
                if e["kind"] == "state"
                and e["node_id"] == after
                and e["state"] in {"running", "skipped"}
            ),
            None,
        )
        if done is not None and started is not None:
            assert done < started, (before, after)
    assert index("start", "running") == 0


async def trace(handle) -> list[dict]:
    return json.loads(await handle.query(TRACE_QUERY))


async def test_review_route_approves_through_fork_and_join(graph_env, tmp_path):
    rig = make_rig(graph_env.client, tmp_path)
    async with rig.worker():
        handle = await rig.start(compiled("review"))
        waiting = await wait_for(
            handle,
            lambda p: (
                states(p)["approve"] == "waiting_approval" and states(p)["audit"] == "completed"
            ),
        )
        assert waiting.run_state == "waiting_approval"
        assert states(waiting)["stopped"] == "skipped"
        (task,) = rig.pending(handle)
        with pytest.raises(WorkflowUpdateFailedError):
            await handle.execute_update(
                GraphWorkflow.control, DebugCommand("x", "approve", "continue", 0)
            )
        rig.decide(task.task_id, "approve")
        assert await rig.deliver() == 1
        result = await asyncio.wait_for(handle.result(), timeout=30)
        entries = await trace(handle)
        progress = await GraphProgressReader(graph_env.client).read(
            compiled("review"), handle.id, handle.result_run_id
        )
    assert result.completed_nodes[0] == "start" and result.completed_nodes[-1] == "done"
    assert result.decisions == {"route": "review"}
    assert set(result.activity_outputs) == {"fetch", "audit"}
    assert_matches_golden(progress, "review-approved")
    assert shape(entries) == shape(SCENARIOS["review-approved"]["entries"])
    assert_partial_order(entries)
    assert [e["seq"] for e in entries] == list(range(1, len(entries) + 1))
    assert len(rig.port.calls) == 2
    assert all(op.startswith("http-") for op, _ in rig.port.calls)
    await Replayer(workflows=[GraphWorkflow]).replay_workflow(await handle.fetch_history())


async def test_default_route_skips_the_fork_without_creating_tasks(graph_env, tmp_path):
    rig = make_rig(graph_env.client, tmp_path)
    plan = compiled("auto")
    async with rig.worker():
        handle = await rig.start(plan)
        result = await asyncio.wait_for(handle.result(), timeout=30)
        entries = await trace(handle)
    assert result.decisions == {"route": "auto"}
    assert result.completed_nodes == ("start", "fetch", "route", "stopped")
    assert entries == SCENARIOS["auto-route"]["entries"]
    assert rig.pending(handle) == []
    # Closed runs are readable without any worker.
    progress = await GraphProgressReader(graph_env.client).read(
        plan, handle.id, handle.result_run_id
    )
    assert_matches_golden(progress, "auto-route")


async def test_status_code_hold_route_is_taken_when_fetch_is_not_200(graph_env, tmp_path):
    rig = make_rig(graph_env.client, tmp_path, FakeMockPort({"/employees/status": 202}))
    async with rig.worker():
        handle = await rig.start(compiled("review"))
        result = await asyncio.wait_for(handle.result(), timeout=30)
    assert result.decisions == {"route": "hold"}
    assert result.completed_nodes == ("start", "fetch", "route", "stopped")
    assert rig.pending(handle) == []


async def test_rejected_approval_fails_the_run_and_keeps_the_completed_sibling(graph_env, tmp_path):
    rig = make_rig(graph_env.client, tmp_path)
    plan = compiled("review")
    async with rig.worker():
        handle = await rig.start(plan)
        await wait_for(
            handle,
            lambda p: (
                states(p)["approve"] == "waiting_approval" and states(p)["audit"] == "completed"
            ),
        )
        (task,) = rig.pending(handle)
        rig.decide(task.task_id, "reject")
        await rig.deliver()
        with pytest.raises(WorkflowFailureError):
            await asyncio.wait_for(handle.result(), timeout=30)
        entries = await trace(handle)
    progress = await GraphProgressReader(graph_env.client).read(
        plan, handle.id, handle.result_run_id
    )
    assert_matches_golden(progress, "review-rejected")
    assert shape(entries) == shape(SCENARIOS["review-rejected"]["entries"])


async def test_failing_branch_cancels_the_waiting_sibling_without_compensation(graph_env, tmp_path):
    port = FakeMockPort()
    port.failing["/audits"] = "fixture_mismatch"
    rig = make_rig(graph_env.client, tmp_path, port)
    plan = compiled("review")
    async with rig.worker():
        handle = await rig.start(plan)
        with pytest.raises(WorkflowFailureError) as caught:
            await asyncio.wait_for(handle.result(), timeout=30)
        entries = await trace(handle)
    assert "fixture_mismatch" in repr(caught.value.cause.cause.type)
    progress = await GraphProgressReader(graph_env.client).read(
        plan, handle.id, handle.result_run_id
    )
    assert_matches_golden(progress, "audit-fails")
    external = [e for e in entries if e["kind"] == "external"]
    assert external == [
        {
            "kind": "external",
            "event": "http_failed",
            "node_id": "audit",
            "code": "fixture_mismatch",
            "seq": external[0]["seq"],
        }
    ]
    assert entries[-1]["kind"] == "run" and entries[-1]["run_state"] == "failed"


async def test_worker_restart_while_waiting_resumes_and_replays(graph_env, tmp_path):
    rig = make_rig(graph_env.client, tmp_path)
    async with rig.worker():
        handle = await rig.start(compiled("review"))
        await wait_for(handle, lambda p: states(p)["approve"] == "waiting_approval")
        (task,) = rig.pending(handle)
    # The run is open with no worker: progress is still answered by the next worker.
    async with rig.worker():
        waiting = await wait_for(handle, lambda p: states(p)["approve"] == "waiting_approval")
        assert waiting.run_state in {"running", "waiting_approval"}
        rig.decide(task.task_id, "approve")
        await rig.deliver()
        result = await asyncio.wait_for(handle.result(), timeout=30)
    assert result.completed_nodes[-1] == "done"
    assert len(rig.pending(handle)) == 1
    await Replayer(workflows=[GraphWorkflow]).replay_workflow(await handle.fetch_history())


async def test_duplicate_delivery_is_idempotent_and_late_vote_is_refused(graph_env, tmp_path):
    rig = make_rig(graph_env.client, tmp_path)
    async with rig.worker():
        handle = await rig.start(compiled("review"))
        await wait_for(handle, lambda p: states(p)["approve"] == "waiting_approval")
        (task,) = rig.pending(handle)
        rig.decide(task.task_id, "approve")
        (completion,) = rig.tasks.pending_completions(SCOPE)
        await asyncio.gather(rig.sink.deliver(completion), rig.sink.deliver(completion))
        await rig.sink.deliver(completion)
        result = await asyncio.wait_for(handle.result(), timeout=30)
        entries = await trace(handle)
    assert result.completed_nodes.count("approve") == 1
    assert sum(e.get("event") == "approval_decided" for e in entries) == 1


async def test_progress_reader_reports_pending_dispatch_and_open_runs(graph_env, tmp_path):
    rig = make_rig(graph_env.client, tmp_path)
    plan = compiled("review")
    reader = GraphProgressReader(graph_env.client, rpc_timeout=timedelta(seconds=5))
    pending = await reader.read(plan, "nf-" + "0" * 32, None, dispatched=False)
    assert pending.run_state == "dispatch_pending" and pending.revision == 0
    assert {node.state for node in pending.nodes} == {"pending"}
    async with rig.worker():
        handle = await rig.start(plan)
        live = await wait_for(handle, lambda p: states(p)["approve"] == "waiting_approval")
        read = await reader.read(plan, handle.id, handle.result_run_id)
        assert (
            read.revision >= live.revision and len(json.dumps(read.model_dump(mode="json"))) < 16384
        )
        await handle.terminate()
    closed = await reader.read(plan, handle.id, handle.result_run_id)
    assert closed.run_state == "cancelled"
