"""Managed approvals inside parallel `graph.v1` branches on a real local Temporal (HT-T05l).

Human-task and mock-mode HTTP ports are fakes; this is not browser or production-provider proof.
"""

import asyncio
import json
import os
import shutil

import pytest
import pytest_asyncio
from temporalio.client import WorkflowUpdateFailedError
from temporalio.testing import WorkflowEnvironment
from temporalio.worker import Replayer

from nexusflow.modules.durable_runtime.graph_preflight import compile_graph_plan
from nexusflow.modules.durable_runtime.graph_workflow import GraphWorkflow
from nexusflow.modules.durable_runtime.types import TaskCompletionCommand
from nexusflow.tests.graph_contracts import loader
from nexusflow.tests.runtime.test_graph_support import (
    SCOPE,
    binding,
    make_rig,
    states,
    wait_for,
    workflow_text,
)

pytestmark = [pytest.mark.integration, pytest.mark.asyncio(loop_scope="module")]


@pytest_asyncio.fixture(scope="module", loop_scope="module")
async def graph_env():
    executable = os.environ.get("NEXUSFLOW_TEMPORAL_CLI") or shutil.which("temporal")
    async with await WorkflowEnvironment.start_local(
        dev_server_existing_path=executable, ui=False
    ) as env:
        yield env


async def deliver_eventually(rig, completion, attempts=100):
    """A delivery refused before replay reaches the waiting node stays pending and is retried."""
    for _ in range(attempts):
        try:
            await rig.sink.deliver(completion)
            return
        except Exception:  # noqa: BLE001
            await asyncio.sleep(0.1)
    raise AssertionError("completion was never accepted")


def two_approval_plan():
    value = json.loads(workflow_text())
    first = next(node for node in value["nodes"] if node["node_id"] == "approve")
    value["nodes"] = [
        {**first, "node_id": "approve_b"} if node["node_id"] == "audit" else node
        for node in value["nodes"]
    ]
    for edge in value["edges"]:
        for side in ("source_node_id", "target_node_id"):
            if edge[side] == "audit":
                edge[side] = "approve_b"
    return compile_graph_plan(
        json.dumps(value), binding(), SCOPE, inputs=loader.load("inputs.json")["review"]
    )


async def test_two_branch_approvals_wait_independently_and_join_once(graph_env, tmp_path):
    rig = make_rig(graph_env.client, tmp_path)
    plan = two_approval_plan()
    async with rig.worker():
        handle = await rig.start(plan)
        waiting = await wait_for(
            handle,
            lambda p: states(p)["approve"] == states(p)["approve_b"] == "waiting_approval",
        )
        assert waiting.run_state == "waiting_approval"
        tasks = {task.request.node_invocation_id: task for task in rig.pending(handle)}
        assert set(tasks) == {"approve", "approve_b"}
        assert tasks["approve"].task_id != tasks["approve_b"].task_id
        assert tasks["approve"].request.run_id == tasks["approve_b"].request.run_id == handle.id

        rig.decide(tasks["approve_b"].task_id, "approve")
        assert await rig.deliver() == 1
        partial = await wait_for(handle, lambda p: states(p)["approve_b"] == "completed")
        assert states(partial)["approve"] == "waiting_approval"
        assert states(partial)["join"] == "pending"
        assert partial.run_state == "waiting_approval"

        rig.decide(tasks["approve"].task_id, "approve")
        assert await rig.deliver() == 1
        result = await asyncio.wait_for(handle.result(), timeout=30)
    assert result.completed_nodes[-1] == "done"
    assert set(result.completed_nodes) >= {"approve", "approve_b", "join"}
    await Replayer(workflows=[GraphWorkflow]).replay_workflow(await handle.fetch_history())


async def test_committed_decision_survives_restart_before_delivery_and_dedupes(graph_env, tmp_path):
    rig = make_rig(graph_env.client, tmp_path)
    plan = two_approval_plan()
    async with rig.worker():
        handle = await rig.start(plan)
        await wait_for(
            handle,
            lambda p: states(p)["approve"] == states(p)["approve_b"] == "waiting_approval",
        )
        tasks = {task.request.node_invocation_id: task for task in rig.pending(handle)}
        rig.decide(tasks["approve"].task_id, "approve")
        rig.decide(tasks["approve_b"].task_id, "approve")
    # Decisions are committed in the task store while no worker exists.
    pending = rig.tasks.pending_completions(SCOPE)
    assert len(pending) == 2
    async with rig.worker():
        first, second = pending
        await asyncio.gather(deliver_eventually(rig, first), deliver_eventually(rig, first))
        await deliver_eventually(rig, first)
        await deliver_eventually(rig, second)
        result = await asyncio.wait_for(handle.result(), timeout=30)
    assert result.completed_nodes.count("approve") == 1
    assert result.completed_nodes.count("approve_b") == 1


async def test_branch_rejection_cancels_the_other_waiting_branch(graph_env, tmp_path):
    rig = make_rig(graph_env.client, tmp_path)
    plan = two_approval_plan()
    async with rig.worker():
        handle = await rig.start(plan)
        await wait_for(
            handle,
            lambda p: states(p)["approve"] == states(p)["approve_b"] == "waiting_approval",
        )
        tasks = {task.request.node_invocation_id: task for task in rig.pending(handle)}
        rig.decide(tasks["approve_b"].task_id, "reject")
        await rig.deliver()
        final = await wait_for(handle, lambda p: p.run_state == "failed")
    assert states(final)["approve_b"] == "failed"
    assert states(final)["approve"] == "skipped"
    assert states(final)["join"] == "skipped"


async def test_manual_bypass_and_forged_completions_are_refused(graph_env, tmp_path):
    rig = make_rig(graph_env.client, tmp_path)
    plan = two_approval_plan()
    async with rig.worker():
        handle = await rig.start(plan)
        await wait_for(
            handle,
            lambda p: states(p)["approve"] == states(p)["approve_b"] == "waiting_approval",
        )
        tasks = {task.request.node_invocation_id: task for task in rig.pending(handle)}

        def forged(**change):
            fields = dict(
                completion_id="forged",
                task_id=tasks["approve"].task_id,
                organization_id=SCOPE.organization_id,
                environment_id=SCOPE.environment_id,
                workflow_id=handle.id,
                temporal_run_id=handle.result_run_id,
                node_invocation_id="approve",
                definition_digest=plan.definition_digest,
                definition_revision=plan.binding.release_id,
                outcome="approved",
                task_revision=2,
            )
            return TaskCompletionCommand(**{**fields, **change})

        for change in (
            {"task_id": tasks["approve_b"].task_id},
            {"node_invocation_id": "done"},
            {"definition_digest": "sha256:" + "0" * 64},
            {"definition_revision": "rel-other"},
            {"organization_id": "other"},
            {"task_revision": 1},
        ):
            with pytest.raises(WorkflowUpdateFailedError):
                await handle.execute_update(GraphWorkflow.complete_task, forged(**change))
        with pytest.raises(Exception):  # noqa: B017 - the manual approve update is not exposed
            await handle.execute_update("approve", "bypass")
        progress = await wait_for(handle, lambda p: p.run_state == "waiting_approval")
        assert states(progress)["approve"] == states(progress)["approve_b"] == "waiting_approval"
        await handle.terminate()
