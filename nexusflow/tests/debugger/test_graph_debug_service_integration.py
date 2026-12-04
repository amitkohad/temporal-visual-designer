"""`DebugSessionService` over `TemporalDebugRuntime` for `graph.v1` on real local Temporal (DB-T05n).

Fakes stand in for the project-authorization and activation-readiness ports and for the mock-mode
HTTP adapter; the session repository, dispatch journal, Temporal adapter, interpreter, task service
and completion journal are real. Signed HTTP, the launcher and the browser are not exercised.
"""

import asyncio
import json
import os
import shutil
from dataclasses import dataclass, field
from pathlib import Path
from uuid import uuid4

import pytest
import pytest_asyncio
from temporalio.client import Client, WorkflowFailureError
from temporalio.testing import WorkflowEnvironment
from temporalio.worker import Replayer

from nexusflow.contracts.graph import GRAPH_RUNTIME_VERSION
from nexusflow.contracts.models import Scope
from nexusflow.modules.designer_debugger.graph_types import GraphDebugReconnect, GraphDebugStatus
from nexusflow.modules.designer_debugger.repository import SQLiteDebugSessionRepository
from nexusflow.modules.designer_debugger.service import DebugSessionService
from nexusflow.modules.designer_debugger.temporal import TemporalDebugRuntime
from nexusflow.modules.designer_debugger.types import DebugControl, DebugError, DebugStart
from nexusflow.modules.durable_runtime.graph_workflow import GraphWorkflow
from nexusflow.modules.durable_runtime.temporal_starts import SQLiteDispatchJournal
from nexusflow.modules.identity_environments.types import Environment
from nexusflow.modules.project_versioning.repository import SQLiteProjectRepository
from nexusflow.modules.project_versioning.types import ProjectContent
from nexusflow.tests.graph_contracts import loader
from nexusflow.tests.runtime.test_graph_support import SCOPE, Rig, make_rig

pytestmark = [pytest.mark.integration, pytest.mark.asyncio(loop_scope="module")]

GOLDEN = loader.load("expected_debug_events.json")
API = loader.load("api_responses.json")
PROJECT = "mvp-slice"


@pytest_asyncio.fixture(scope="module", loop_scope="module")
async def graph_env():
    executable = os.environ.get("NEXUSFLOW_TEMPORAL_CLI") or shutil.which("temporal")
    async with await WorkflowEnvironment.start_local(
        dev_server_existing_path=executable, ui=False
    ) as env:
        yield env


class Authorization:
    def __init__(self) -> None:
        self.actor = "alice"

    def authorize(self, scope, permission, project):  # noqa: ANN001, ANN201
        assert permission == "debug.execute"
        return self.actor


@dataclass
class Readiness:
    """Destination readiness port; records the explicitly requested runtime version."""

    versions: list[str] = field(default_factory=list)

    def validate(self, scope, release, request):  # noqa: ANN001, ANN201
        self.versions.append(request.runtime_version)
        return ()

    def retain(self, scope, release, usage):  # noqa: ANN001, ANN201
        pass


@dataclass
class Harness:
    service: DebugSessionService
    rig: Rig
    auth: Authorization
    readiness: Readiness
    client: Client
    projects: SQLiteProjectRepository
    repository: SQLiteDebugSessionRepository


def harness(client: Client, tmp_path: Path, scope: Scope = SCOPE) -> Harness:
    rig = make_rig(client, tmp_path)
    projects = SQLiteProjectRepository(tmp_path / f"projects-{uuid4().hex}.db")
    content = ProjectContent.model_validate_json(json.dumps(loader.load("project.json")["content"]))
    projects.create(scope, PROJECT, "MVP slice", content.model_dump_json(), "Initial", "alice")
    repository = SQLiteDebugSessionRepository(tmp_path / f"debug-{uuid4().hex}.db")

    async def clients(placement: Environment) -> Client:
        return client

    runtime = TemporalDebugRuntime(
        clients, SQLiteDispatchJournal(tmp_path / f"dispatch-{uuid4().hex}.db")
    )
    auth, readiness = Authorization(), Readiness()
    placement = Environment(scope, client.namespace, rig.queue)
    service = DebugSessionService(repository, projects, auth, runtime, placement, readiness)
    return Harness(service, rig, auth, readiness, client, projects, repository)


def start_request(operation: str = "op-1", breakpoints: tuple[str, ...] = ()) -> DebugStart:
    return DebugStart(
        operation_id=operation,
        source_revision=1,
        workflow_id="mvp-slice",
        configuration_revision="local-v1",
        input=loader.load("inputs.json")["review"],
        breakpoints=breakpoints,
        mode="real",
        runtime_version=GRAPH_RUNTIME_VERSION,
    )


async def until_paused(h: Harness, session_id: str, node_id: str) -> GraphDebugStatus:
    async def observe() -> GraphDebugStatus:
        while True:
            current = await h.service.status(SCOPE, PROJECT, session_id)
            assert isinstance(current, GraphDebugStatus)
            if current.snapshot.state == "paused" and current.snapshot.node_id == node_id:
                return current
            await asyncio.sleep(0.05)

    return await asyncio.wait_for(observe(), timeout=20)


async def step(h: Harness, session_id: str, node_id: str, action: str = "step_over") -> int:
    current = await until_paused(h, session_id, node_id)
    receipt = await h.service.control(
        SCOPE,
        PROJECT,
        session_id,
        DebugControl(
            command_id=f"{action}-{node_id}",
            node_id=node_id,
            action=action,  # type: ignore[arg-type]
            expected_revision=current.snapshot.revision,
        ),
    )
    return receipt.revision


async def events(h: Harness, session_id: str) -> list[dict]:
    after, result = 0, []
    while True:
        page = await h.service.list_events(SCOPE, PROJECT, session_id, after=after)
        result.extend(event.model_dump(mode="json") for event in page.events)
        after = page.next_after
        if not page.has_more:
            return result


def without_session(value: dict) -> dict:
    return {key: item for key, item in value.items() if key != "session_id"}


async def test_service_steps_fork_join_and_decision_with_redacted_inspection(graph_env, tmp_path):
    h = harness(graph_env.client, tmp_path)
    async with h.rig.worker():
        session = await h.service.start(SCOPE, PROJECT, start_request())
        assert session.state == "started" and h.readiness.versions == [GRAPH_RUNTIME_VERSION]
        assert await h.service.start(SCOPE, PROJECT, start_request()) == session
        sid = session.session_id
        for node_id in ("fetch", "route", "approve"):
            await step(h, sid, node_id)
        mid_fork = await until_paused(h, sid, "audit")
        reconnect = await h.service.reconnect(SCOPE, PROJECT, sid)
        route = await h.service.inspect_route(SCOPE, PROJECT, sid, "route")
        with pytest.raises(DebugError) as not_a_decision:
            await h.service.inspect_route(SCOPE, PROJECT, sid, "fetch")
        output = await h.service.inspect_output(SCOPE, PROJECT, sid, "fetch")
        literal = await h.service.inspect_step_input(SCOPE, PROJECT, sid, "fetch")
        await step(h, sid, "audit")

        async def waiting() -> None:
            while (await h.service.status(SCOPE, PROJECT, sid)).snapshot.state != (
                "waiting_approval"
            ) or not h.rig.pending(h.client.get_workflow_handle(session.execution_id)):
                await asyncio.sleep(0.05)

        await asyncio.wait_for(waiting(), timeout=20)
        handle = h.client.get_workflow_handle(session.execution_id, run_id=session.temporal_run_id)
        (task,) = h.rig.pending(handle)
        h.rig.decide(task.task_id, "approve")
        assert await h.rig.deliver() == 1
        await asyncio.wait_for(handle.result(), timeout=30)
        final = await h.service.status(SCOPE, PROJECT, sid)
        streamed = await events(h, sid)
        history = await handle.fetch_history()

    sample = API["debug_status"]
    assert mid_fork.frontier.model_dump(mode="json") == sample["frontier"]
    for key in ("node_id", "state", "revision", "runtime_version", "definition_digest"):
        assert getattr(mid_fork.snapshot, key) == sample["snapshot"][key], key
    assert list(mid_fork.snapshot.completed_nodes) == sample["snapshot"]["completed_nodes"]
    assert isinstance(reconnect, GraphDebugReconnect)
    assert reconnect.frontier == mid_fork.frontier and reconnect.next_after >= 1
    assert without_session(route.model_dump(mode="json")) == without_session(
        API["route_inspection"]
    )
    assert not_a_decision.value.code == "conflict"
    expected_output = API["step_output_fetch"]
    assert output.activity_ref.model_dump(mode="json") == expected_output["activity_ref"]
    assert set(output.values) == set(expected_output["values"])
    assert (output.values["status_code"], output.values["execution_mode"]) == (200, "mock")
    assert output.redacted_paths == () and not output.truncated
    # The literal HTTP request stays behind the descriptor's non-inspectable schema.
    assert literal.values == {} and literal.redacted_paths == ("",)
    assert streamed == GOLDEN["events"]
    assert isinstance(final, GraphDebugStatus) and final.snapshot.state == "completed"
    assert final.frontier.next_node_id == "" and final.frontier.queued == ()
    await Replayer(workflows=[GraphWorkflow]).replay_workflow(history)


async def test_service_binds_owner_revision_breakpoints_and_dev_placement(graph_env, tmp_path):
    h = harness(graph_env.client, tmp_path)
    async with h.rig.worker():
        session = await h.service.start(SCOPE, PROJECT, start_request(breakpoints=("audit",)))
        sid = session.session_id
        await until_paused(h, sid, "fetch")
        breakpoints = await h.service.get_breakpoints(SCOPE, PROJECT, sid)
        assert breakpoints.breakpoints == ("audit",)
        with pytest.raises(DebugError) as stale:
            await h.service.control(
                SCOPE,
                PROJECT,
                sid,
                DebugControl(
                    command_id="wrong-node",
                    node_id="route",
                    action="step_over",
                    expected_revision=0,
                ),
            )
        assert stale.value.code == "conflict"
        h.auth.actor = "mallory"
        for denied in (
            h.service.status(SCOPE, PROJECT, sid),
            h.service.reconnect(SCOPE, PROJECT, sid),
            h.service.list_events(SCOPE, PROJECT, sid),
            h.service.inspect_route(SCOPE, PROJECT, sid, "route"),
            h.service.inspect_output(SCOPE, PROJECT, sid, "fetch"),
        ):
            with pytest.raises(DebugError) as foreign:
                await denied
            assert foreign.value.code == "forbidden"
        h.auth.actor = "alice"
        await step(h, sid, "fetch", "continue")
        paused = await until_paused(h, sid, "audit")
        assert paused.frontier.queued == ("audit",) and paused.frontier.in_flight == ("approve",)
        await step(h, sid, "audit", "cancel")
        handle = h.client.get_workflow_handle(session.execution_id, run_id=session.temporal_run_id)
        with pytest.raises(WorkflowFailureError):
            await asyncio.wait_for(handle.result(), timeout=30)
        final = await h.service.status(SCOPE, PROJECT, sid)
    assert final.snapshot.state == "cancelled"
    assert len(h.rig.port.calls) == 1

    uat = Scope(organization_id=SCOPE.organization_id, environment_id="uat")
    other = harness(graph_env.client, tmp_path, uat)
    with pytest.raises(DebugError) as not_dev:
        await other.service.start(uat, PROJECT, start_request("op-uat"))
    assert not_dev.value.code == "forbidden"
