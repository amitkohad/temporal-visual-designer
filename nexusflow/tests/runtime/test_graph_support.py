"""Shared builders for the `graph.v1` runtime tests (no tests live here)."""

import asyncio
import json
from collections.abc import Callable
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from datetime import timedelta
from pathlib import Path
from uuid import uuid4

from temporalio.client import Client, WorkflowHandle
from temporalio.worker import Worker

from nexusflow.contracts import Scope
from nexusflow.contracts.graph import ExecutionProgress, GraphPlan, canonical_graph_plan_json
from nexusflow.modules.connectors.activity_types import HTTPActivityError, HTTPJSONActivityOutput
from nexusflow.modules.connectors.temporal_graph_mocks import GraphHTTPJSONMockActivities
from nexusflow.modules.durable_runtime.graph_preflight import compile_graph_plan
from nexusflow.modules.durable_runtime.graph_worker import graph_worker_options
from nexusflow.modules.durable_runtime.graph_workflow import GraphWorkflow
from nexusflow.modules.durable_runtime.human_completions import (
    SQLiteCompletionJournal,
    TemporalCompletionSink,
)
from nexusflow.modules.durable_runtime.task_creation import TaskCreationActivities
from nexusflow.modules.durable_runtime.types import ReleaseBinding
from nexusflow.modules.human_tasks.service import TaskService
from nexusflow.modules.human_tasks.types import DecisionRequest
from nexusflow.tests.graph_contracts import loader

APPROVER = "22222222-2222-4222-8222-222222222222"
SCOPE = Scope(organization_id="local-demo", environment_id="dev")


def binding() -> ReleaseBinding:
    return ReleaseBinding(**loader.load("binding.json"))


def workflow_text() -> str:
    return loader.read_text("workflow.json")


def compiled(kind: str = "review", *, text: str | None = None) -> GraphPlan:
    return compile_graph_plan(
        text or workflow_text(), binding(), SCOPE, inputs=loader.load("inputs.json")[kind]
    )


def plan_json(plan: GraphPlan) -> str:
    return canonical_graph_plan_json(plan)


class FakeMockPort:
    """Trusted mock-mode adapter port: status per request path, optional per-path failure."""

    def __init__(self, statuses: dict[str, int] | None = None) -> None:
        self.statuses = {"/employees/status": 200, "/audits": 201, **(statuses or {})}
        self.failing: dict[str, str] = {}
        self.calls: list[tuple[str, str]] = []

    async def execute(self, scope, operation_id, inputs):  # noqa: ANN001, ANN201
        assert scope == SCOPE and inputs.execution_mode == "mock"
        self.calls.append((operation_id, inputs.path))
        if inputs.path in self.failing:
            raise HTTPActivityError(self.failing[inputs.path])  # type: ignore[arg-type]
        return HTTPJSONActivityOutput(
            operation_id=operation_id,
            status_code=self.statuses[inputs.path],
            execution_mode="mock",
        )


class Directory:
    def resolve(self, scope, user_ids, group_ids):  # noqa: ANN001, ANN201
        return user_ids


class Authorization:
    def authorize(self, scope, permission, resource_id):  # noqa: ANN001, ANN201
        return APPROVER


@dataclass
class Rig:
    client: Client
    queue: str
    tasks: TaskService
    journal: SQLiteCompletionJournal
    port: FakeMockPort
    http: GraphHTTPJSONMockActivities
    creation: TaskCreationActivities
    sink: TemporalCompletionSink
    delivered: list[str] = field(default_factory=list)

    def worker(self) -> Worker:
        return Worker(
            self.client,
            task_queue=self.queue,
            **graph_worker_options(http=self.http, tasks=self.creation),
        )

    async def start(self, plan: GraphPlan) -> WorkflowHandle:
        return await self.client.start_workflow(
            GraphWorkflow.run,
            plan_json(plan),
            id="nf-" + uuid4().hex,
            task_queue=self.queue,
            execution_timeout=timedelta(minutes=2),
        )

    def pending(self, handle: WorkflowHandle) -> list:
        return list(self.tasks.list_tasks(SCOPE, run_id=handle.id).items)

    def decide(self, task_id: str, vote: str, command: str = "vote") -> None:
        self.tasks.decide(
            SCOPE,
            task_id,
            DecisionRequest(command_id=command, expected_revision=1, decision=vote),
        )

    async def deliver(self) -> int:
        return await self.tasks.deliver_pending_async(SCOPE, self.sink)


def make_rig(client: Client, tmp_path: Path, port: FakeMockPort | None = None) -> Rig:
    queue = "graph-" + uuid4().hex
    tasks = TaskService(tmp_path / f"tasks-{uuid4().hex}.db", Authorization(), Directory())
    journal = SQLiteCompletionJournal(tmp_path / f"journal-{uuid4().hex}.db")
    port = port or FakeMockPort()
    return Rig(
        client,
        queue,
        tasks,
        journal,
        port,
        GraphHTTPJSONMockActivities(port, SCOPE, client.namespace, queue),
        TaskCreationActivities(tasks, journal, client, SCOPE),
        TemporalCompletionSink(client, journal, SCOPE),
    )


@asynccontextmanager
async def running(rig: Rig):  # noqa: ANN201
    async with rig.worker():
        yield


async def wait_for(
    handle: WorkflowHandle, predicate: Callable[[ExecutionProgress], bool], timeout: float = 20
) -> ExecutionProgress:
    async def observe() -> ExecutionProgress:
        while True:
            progress = ExecutionProgress.model_validate_json(
                await handle.query(GraphWorkflow.node_progress)
            )
            if predicate(progress):
                return progress
            await asyncio.sleep(0.05)

    return await asyncio.wait_for(observe(), timeout=timeout)


def states(progress: ExecutionProgress) -> dict[str, str]:
    return {node.node_id: node.state for node in progress.nodes}


def trace_text(trace: list[dict]) -> str:
    return json.dumps(trace, sort_keys=True)
