"""proof.v1 child-workflow compile and Temporal await/abandon semantics."""

from __future__ import annotations

import json
from dataclasses import replace
from datetime import timedelta

import pytest
from temporalio.testing import WorkflowEnvironment
from temporalio.worker import Worker

from nexusflow.contracts import Scope
from nexusflow.modules.durable_runtime.child_workflow import (
    compile_plan_with_children,
)
from nexusflow.modules.durable_runtime.preflight import PlanError, compile_plan
from nexusflow.modules.durable_runtime.types import ReleaseBinding, decode_child_plan
from nexusflow.modules.durable_runtime.workflow import ProofWorkflow

BINDING = ReleaseBinding("acme", "dev", "release-1", "sha256:" + "a" * 64, "config-1")
SCOPE = Scope(organization_id="acme", environment_id="dev")


def _linear(workflow_id: str, middle_kind: str = "wait", mapping: dict | None = None) -> dict:
    return {
        "schema_version": "0.1",
        "workflow_id": workflow_id,
        "input_schema": {"type": "object"},
        "output_schema": {"type": "object"},
        "start_definitions": [{"start_id": "manual", "node_id": "start", "kind": "manual"}],
        "nodes": [
            {
                "node_id": "start",
                "kind": "start",
                "named_ports": {"inputs": [], "outputs": ["out"]},
                "input_mapping": {},
            },
            {
                "node_id": "middle",
                "kind": middle_kind,
                "named_ports": {"inputs": ["in"], "outputs": ["out"]},
                "input_mapping": mapping
                if mapping is not None
                else ({"seconds": 0} if middle_kind == "wait" else {}),
            },
            {
                "node_id": "end",
                "kind": "end",
                "named_ports": {"inputs": ["in"], "outputs": []},
                "input_mapping": {},
            },
        ],
        "edges": [
            {
                "source_node_id": "start",
                "source_port": "out",
                "target_node_id": "middle",
                "target_port": "in",
            },
            {
                "source_node_id": "middle",
                "source_port": "out",
                "target_node_id": "end",
                "target_port": "in",
            },
        ],
        "error_routes": [],
    }


def test_compile_plan_accepts_child_workflow_mapping(binding=BINDING, scope=SCOPE):
    parent = _linear(
        "parent",
        "child_workflow",
        {"workflow_id": "child", "completion": "await", "input": {"x": 1}},
    )
    plan = compile_plan(json.dumps(parent), binding, scope)
    step = next(item for item in plan.steps if item.kind == "child_workflow")
    assert step.child_plan_json == ""
    assert json.loads(step.input_json)["workflow_id"] == "child"


def test_compile_plan_rejects_bad_child_mapping():
    parent = _linear("parent", "child_workflow", {"workflow_id": "child", "completion": "nope"})
    with pytest.raises(PlanError, match="completion"):
        compile_plan(json.dumps(parent), BINDING, SCOPE)


def test_compile_with_children_embeds_nested_plan():
    child = _linear("child")
    parent = _linear(
        "parent",
        "child_workflow",
        {"workflow_id": "child", "completion": "await", "input": {}},
    )
    plan = compile_plan_with_children(
        json.dumps(parent),
        BINDING,
        SCOPE,
        siblings={"child": json.dumps(child)},
    )
    step = next(item for item in plan.steps if item.kind == "child_workflow")
    nested = decode_child_plan(step.child_plan_json)
    assert nested.workflow_id == "child"
    assert [item.kind for item in nested.steps] == ["start", "wait", "end"]


def test_compile_with_children_rejects_missing_and_recursion():
    parent = _linear(
        "parent",
        "child_workflow",
        {"workflow_id": "missing", "completion": "await"},
    )
    with pytest.raises(PlanError, match="not in the active release"):
        compile_plan_with_children(json.dumps(parent), BINDING, SCOPE, siblings={})
    looped = _linear(
        "parent",
        "child_workflow",
        {"workflow_id": "parent", "completion": "await"},
    )
    with pytest.raises(PlanError, match="recursive"):
        compile_plan_with_children(
            json.dumps(looped),
            BINDING,
            SCOPE,
            siblings={"parent": json.dumps(looped)},
        )


@pytest.mark.asyncio
async def test_await_child_workflow_completes_and_records_summary():
    child = _linear("child")
    parent = _linear(
        "parent",
        "child_workflow",
        {"workflow_id": "child", "completion": "await", "input": {}},
    )
    plan = compile_plan_with_children(
        json.dumps(parent),
        BINDING,
        SCOPE,
        siblings={"child": json.dumps(child)},
    )
    async with await WorkflowEnvironment.start_time_skipping() as env:
        async with Worker(env.client, task_queue="child-q", workflows=[ProofWorkflow]):
            result = await env.client.execute_workflow(
                ProofWorkflow.run,
                plan,
                id="nf-" + "a" * 32,
                task_queue="child-q",
                execution_timeout=timedelta(seconds=30),
            )
    assert result.completed_nodes == ("start", "middle", "end")
    summary = json.loads(result.activity_outputs["middle"])
    assert summary["completion"] == "await"
    assert summary["workflow_id"] == "child"
    assert summary["completed_nodes"] == ["start", "middle", "end"]


@pytest.mark.asyncio
async def test_abandon_child_workflow_does_not_block_parent():
    child = _linear("child")
    parent = _linear(
        "parent",
        "child_workflow",
        {"workflow_id": "child", "completion": "abandon", "input": {}},
    )
    plan = compile_plan_with_children(
        json.dumps(parent),
        BINDING,
        SCOPE,
        siblings={"child": json.dumps(child)},
    )
    async with await WorkflowEnvironment.start_time_skipping() as env:
        async with Worker(env.client, task_queue="child-abandon-q", workflows=[ProofWorkflow]):
            result = await env.client.execute_workflow(
                ProofWorkflow.run,
                plan,
                id="nf-" + "b" * 32,
                task_queue="child-abandon-q",
                execution_timeout=timedelta(seconds=30),
            )
    assert result.completed_nodes == ("start", "middle", "end")
    summary = json.loads(result.activity_outputs["middle"])
    assert summary["completion"] == "abandon"
    assert "completed_nodes" not in summary


@pytest.mark.asyncio
async def test_await_child_failure_fails_parent():
    # Force an unsupported kind inside the child after compile by mutating plan.
    from temporalio.client import WorkflowFailureError

    from nexusflow.modules.durable_runtime.types import encode_child_plan

    child = _linear("child")
    parent = _linear(
        "parent",
        "child_workflow",
        {"workflow_id": "child", "completion": "await"},
    )
    plan = compile_plan_with_children(
        json.dumps(parent),
        BINDING,
        SCOPE,
        siblings={"child": json.dumps(child)},
    )
    step = next(item for item in plan.steps if item.kind == "child_workflow")
    nested = decode_child_plan(step.child_plan_json)
    bad_steps = tuple(
        replace(item, kind="decision") if item.node_id == "middle" else item
        for item in nested.steps
    )
    broken = replace(nested, steps=bad_steps)
    steps = tuple(
        replace(item, child_plan_json=encode_child_plan(broken))
        if item.kind == "child_workflow"
        else item
        for item in plan.steps
    )
    broken_parent = replace(plan, steps=steps)
    async with await WorkflowEnvironment.start_time_skipping() as env:
        async with Worker(env.client, task_queue="child-fail-q", workflows=[ProofWorkflow]):
            with pytest.raises(WorkflowFailureError):
                await env.client.execute_workflow(
                    ProofWorkflow.run,
                    broken_parent,
                    id="nf-" + "c" * 32,
                    task_queue="child-fail-q",
                    execution_timeout=timedelta(seconds=30),
                )
