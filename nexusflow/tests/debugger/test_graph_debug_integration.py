"""`graph.v1` debug gates on a real local Temporal server (DB-T02o, ADR 0073 s6).

The interpreter runs behind the fake mock-mode HTTP port, the SQLite task service and the real
completion journal. Event streams and frontier checkpoints are compared with the golden
`expected_debug_events.json`. No signed HTTP, browser or production provider is involved.
"""

import asyncio
import json
import os
import shutil
from collections.abc import Callable
from dataclasses import asdict

import pytest
import pytest_asyncio
from temporalio.client import (
    WorkflowFailureError,
    WorkflowHandle,
    WorkflowQueryFailedError,
    WorkflowUpdateFailedError,
)
from temporalio.exceptions import CancelledError
from temporalio.testing import WorkflowEnvironment
from temporalio.worker import Replayer

from nexusflow.modules.durable_runtime.graph_debug import (
    DEBUG_FRONTIER_QUERY,
    DECISION_ROUTE_QUERY,
    GraphDebugEventBatch,
    GraphDebugReconnectState,
    GraphDebugStatusState,
    GraphDecisionRoute,
)
from nexusflow.modules.durable_runtime.graph_preflight import compile_graph_plan
from nexusflow.modules.durable_runtime.graph_workflow import GraphWorkflow
from nexusflow.modules.durable_runtime.types import (
    DebugBreakpointCommand,
    DebugCommand,
    DebugEventQuery,
    DebugStepOutput,
)
from nexusflow.tests.graph_contracts import loader
from nexusflow.tests.runtime.test_graph_support import SCOPE, Rig, binding, make_rig, workflow_text

pytestmark = [pytest.mark.integration, pytest.mark.asyncio(loop_scope="module")]

GOLDEN = loader.load("expected_debug_events.json")
API = loader.load("api_responses.json")


@pytest_asyncio.fixture(scope="module", loop_scope="module")
async def graph_env():
    executable = os.environ.get("NEXUSFLOW_TEMPORAL_CLI") or shutil.which("temporal")
    async with await WorkflowEnvironment.start_local(
        dev_server_existing_path=executable, ui=False
    ) as env:
        yield env


def debug_plan(kind: str = "review", breakpoints: tuple[str, ...] = ()):
    return compile_graph_plan(
        workflow_text(),
        binding(),
        SCOPE,
        inputs=loader.load("inputs.json")[kind],
        debug=True,
        breakpoints=breakpoints,
    )


async def status(handle: WorkflowHandle) -> GraphDebugStatusState:
    return await handle.query(DEBUG_FRONTIER_QUERY, result_type=GraphDebugStatusState)


async def until(
    handle: WorkflowHandle,
    predicate: Callable[[GraphDebugStatusState], bool],
    timeout: float = 20,
) -> GraphDebugStatusState:
    async def observe() -> GraphDebugStatusState:
        while True:
            current = await status(handle)
            if predicate(current):
                return current
            await asyncio.sleep(0.05)

    return await asyncio.wait_for(observe(), timeout=timeout)


def paused_at(node_id: str) -> Callable[[GraphDebugStatusState], bool]:
    return lambda s: s.snapshot.state == "paused" and s.snapshot.node_id == node_id


async def command(handle: WorkflowHandle, node_id: str, action: str = "step_over", **kw):
    current = await status(handle)
    revision = kw.pop("revision", current.snapshot.revision)
    return await handle.execute_update(
        GraphWorkflow.control,
        DebugCommand(
            kw.pop("command_id", f"{action}-{node_id}-{revision}"), node_id, action, revision
        ),
    )


async def all_events(handle: WorkflowHandle) -> tuple[list[dict], list[GraphDebugEventBatch]]:
    pages, after, events = [], 0, []
    while True:
        page = await handle.query(
            GraphWorkflow.debug_events, DebugEventQuery(after, 25), result_type=GraphDebugEventBatch
        )
        pages.append(page)
        events.extend(asdict(event) for event in page.events)
        after = page.next_after
        if not page.has_more:
            return events, pages


def plain(value: object) -> object:
    return json.loads(json.dumps(asdict(value) if not isinstance(value, dict) else value))


async def step_review_to_completion(rig: Rig, handle: WorkflowHandle) -> dict[str, dict]:
    """Step every gate of `review-approved` and record frontiers at each announced pause."""
    frontiers: dict[str, dict] = {}

    async def capture(node_id: str) -> None:
        current = await until(handle, paused_at(node_id))
        events, _ = await all_events(handle)
        frontiers[str(events[-1]["sequence"])] = plain(current.frontier)

    for node_id in ("fetch", "route", "approve"):
        await capture(node_id)
        await command(handle, node_id)
    await capture("audit")
    await command(handle, "audit")
    await until(
        handle,
        lambda s: s.snapshot.state == "waiting_approval" and "audit" in s.snapshot.completed_nodes,
    )
    (task,) = rig.pending(handle)
    rig.decide(task.task_id, "approve")
    assert await rig.deliver() == 1
    await asyncio.wait_for(handle.result(), timeout=30)
    return frontiers


async def test_stepping_review_matches_golden_stream_and_frontiers(graph_env, tmp_path):
    rig = make_rig(graph_env.client, tmp_path)
    async with rig.worker():
        handle = await rig.start(debug_plan())
        frontiers = await step_review_to_completion(rig, handle)
        events, pages = await all_events(handle)
        route = await handle.query(DECISION_ROUTE_QUERY, "route", result_type=GraphDecisionRoute)
        output = await handle.query(GraphWorkflow.step_output, "fetch")
        reconnect = await handle.query(GraphWorkflow.debug_reconnect)
        final = await status(handle)
        history = await handle.fetch_history()
    assert [plain(e) for e in events] == GOLDEN["events"]
    assert frontiers == GOLDEN["frontier_at_pause"]
    assert [
        {
            "after": index * 25,
            "has_more": page.has_more,
            "limit": 25,
            "next_after": page.next_after,
            "returned": [page.events[0].sequence, page.events[-1].sequence],
        }
        for index, page in enumerate(pages)
    ] == GOLDEN["pages"]
    assert (route.port, route.rule_index) == (
        API["route_inspection"]["port"],
        API["route_inspection"]["rule_index"],
    )
    assert isinstance(output, DebugStepOutput)
    assert set(json.loads(output.output_json)) == {"operation_id", "status_code", "execution_mode"}
    assert json.loads(output.output_json)["status_code"] == 200
    assert isinstance(reconnect, GraphDebugReconnectState)
    assert reconnect.latest_sequence == 31 and reconnect.frontier.next_node_id == ""
    assert final.snapshot.state == "completed" and final.snapshot.node_id == "done"
    assert final.snapshot.completed_nodes == tuple(sorted(final.snapshot.completed_nodes))
    await Replayer(workflows=[GraphWorkflow]).replay_workflow(history)


async def test_status_mid_fork_matches_the_mocked_api_sample(graph_env, tmp_path):
    rig = make_rig(graph_env.client, tmp_path)
    async with rig.worker():
        handle = await rig.start(debug_plan())
        for node_id in ("fetch", "route", "approve"):
            await until(handle, paused_at(node_id))
            await command(handle, node_id)
        current = await until(handle, paused_at("audit"))
        await handle.terminate("test cleanup")
    sample = API["debug_status"]
    assert plain(current.frontier) == sample["frontier"]
    for key in ("node_id", "state", "revision", "runtime_version", "definition_digest"):
        assert getattr(current.snapshot, key) == sample["snapshot"][key], key
    assert list(current.snapshot.completed_nodes) == sample["snapshot"]["completed_nodes"]


async def test_pause_survives_worker_restart_and_replays(graph_env, tmp_path):
    rig = make_rig(graph_env.client, tmp_path)
    async with rig.worker():
        handle = await rig.start(debug_plan())
        await until(handle, paused_at("fetch"))
        await command(handle, "fetch")
        await until(handle, paused_at("route"))
    # The worker is gone; the pause and its frontier stay queryable after a fresh worker joins.
    async with rig.worker():
        resumed = await until(handle, paused_at("route"))
        assert resumed.frontier.queued == ("route",) and resumed.snapshot.revision == 1
        assert rig.port.calls and len(rig.port.calls) == 1
        await command(handle, "route", "continue")
        await until(
            handle,
            lambda s: (
                s.snapshot.state == "waiting_approval"
                and {"approve", "audit"}
                <= set(s.frontier.in_flight) | set(s.snapshot.completed_nodes)
            ),
        )
        (task,) = rig.pending(handle)
        rig.decide(task.task_id, "approve")
        assert await rig.deliver() == 1
        result = await asyncio.wait_for(handle.result(), timeout=30)
        history = await handle.fetch_history()
        events, _ = await all_events(handle)
    assert result.completed_nodes[-1] == "done"
    assert len(rig.port.calls) == 2
    assert [e["node_id"] for e in events if e["kind"] == "paused"] == ["fetch", "route"]
    await Replayer(workflows=[GraphWorkflow]).replay_workflow(history)


async def test_continue_stops_only_at_breakpoints_and_branch_breakpoint_serializes(
    graph_env, tmp_path
):
    rig = make_rig(graph_env.client, tmp_path)
    async with rig.worker():
        handle = await rig.start(debug_plan(breakpoints=("audit",)))
        await until(handle, paused_at("fetch"))
        await command(handle, "fetch", "continue")
        paused = await until(handle, paused_at("audit"))
        assert paused.frontier.queued == ("audit",)
        assert paused.frontier.in_flight == ("approve",)
        assert {"fetch", "route", "fork"} <= set(paused.snapshot.completed_nodes)
        await command(handle, "audit", "continue")
        await until(handle, lambda s: s.snapshot.state == "waiting_approval")
        (task,) = rig.pending(handle)
        rig.decide(task.task_id, "approve")
        await rig.deliver()
        await asyncio.wait_for(handle.result(), timeout=30)
        events, _ = await all_events(handle)
    assert [e["node_id"] for e in events if e["kind"] == "paused"] == ["fetch", "audit"]


async def test_commands_are_bound_to_the_frontier_head_and_revision(graph_env, tmp_path):
    rig = make_rig(graph_env.client, tmp_path)
    async with rig.worker():
        handle = await rig.start(debug_plan())
        for node_id in ("fetch", "route"):
            await until(handle, paused_at(node_id))
            await command(handle, node_id)
        await until(handle, paused_at("approve"))
        current = await status(handle)
        rejected = [
            DebugCommand("wrong-node", "audit", "step_over", current.snapshot.revision),
            DebugCommand("stale", "approve", "step_over", current.snapshot.revision - 1),
            DebugCommand("bad-action", "approve", "jump", current.snapshot.revision),
        ]
        for item in rejected:
            with pytest.raises(WorkflowUpdateFailedError):
                await handle.execute_update(GraphWorkflow.control, item)
        for targets in (("fork",), ("join",), ("audit", "approve"), ("missing",)):
            with pytest.raises(WorkflowUpdateFailedError):
                await handle.execute_update(
                    GraphWorkflow.replace_breakpoints,
                    DebugBreakpointCommand("bp-bad", "approve", targets, current.snapshot.revision),
                )
        receipt = await handle.execute_update(
            GraphWorkflow.replace_breakpoints,
            DebugBreakpointCommand("bp", "approve", ("audit",), current.snapshot.revision),
        )
        # The overlay change never releases the announced head.
        still = await status(handle)
        assert still.snapshot.state == "paused" and still.snapshot.node_id == "approve"
        assert still.snapshot.revision == receipt.revision
        breakpoints = await handle.query(GraphWorkflow.debug_breakpoints)
        assert breakpoints.breakpoints == ("audit",)
        first = await command(handle, "approve", command_id="same")
        again = await handle.execute_update(
            GraphWorkflow.control,
            DebugCommand("same", "approve", "step_over", first.revision - 1),
        )
        assert again == first
        await handle.terminate("test cleanup")


async def test_cancel_at_a_paused_gate_dispatches_nothing_further(graph_env, tmp_path):
    rig = make_rig(graph_env.client, tmp_path)
    async with rig.worker():
        handle = await rig.start(debug_plan())
        await until(handle, paused_at("fetch"))
        receipt = await command(handle, "fetch", "cancel")
        assert (await status(handle)).snapshot.state == "cancelling"
        await handle.cancel()
        with pytest.raises(WorkflowFailureError) as failure:
            await asyncio.wait_for(handle.result(), timeout=30)
        history = await handle.fetch_history()
        events, _ = await all_events(handle)
    assert isinstance(failure.value.cause, CancelledError)
    assert receipt.revision == 1 and rig.port.calls == []
    assert events[-1]["kind"] == "cancelled" and events[-1]["node_id"] is None
    await Replayer(workflows=[GraphWorkflow]).replay_workflow(history)


async def test_default_route_reports_no_rule_and_normal_runs_refuse_debug(graph_env, tmp_path):
    rig = make_rig(graph_env.client, tmp_path)
    async with rig.worker():
        handle = await rig.start(debug_plan("auto", breakpoints=("route",)))
        await until(handle, paused_at("fetch"))
        await command(handle, "fetch", "continue")
        await until(handle, paused_at("route"))
        await command(handle, "route", "continue")
        await asyncio.wait_for(handle.result(), timeout=30)
        route = await handle.query(DECISION_ROUTE_QUERY, "route", result_type=GraphDecisionRoute)
        normal = await rig.start(
            compile_graph_plan(
                workflow_text(), binding(), SCOPE, inputs=loader.load("inputs.json")["auto"]
            )
        )
        await asyncio.wait_for(normal.result(), timeout=30)
        for query, args in (
            (GraphWorkflow.debug_reconnect, ()),
            (GraphWorkflow.debug_breakpoints, ()),
            (GraphWorkflow.step_output, ("fetch",)),
        ):
            with pytest.raises(WorkflowQueryFailedError):
                await normal.query(query, *args)
        with pytest.raises(WorkflowQueryFailedError):
            await normal.query(DECISION_ROUTE_QUERY, "route", result_type=GraphDecisionRoute)
    assert (route.port, route.rule_index) == ("auto", None)
