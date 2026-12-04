"""`graph.v1` session routing and fail-closed binding of runtime reads, with fake ports (DB-T02o)."""

import json
from dataclasses import replace

import pytest

from nexusflow.contracts.graph import GRAPH_RUNTIME_VERSION, GraphDebugEvents, GraphPlan
from nexusflow.modules.designer_debugger.graph_types import GraphDebugReconnect, GraphDebugStatus
from nexusflow.modules.designer_debugger.repository import SQLiteDebugSessionRepository
from nexusflow.modules.designer_debugger.service import DebugSessionService
from nexusflow.modules.designer_debugger.types import DebugError, DebugStart
from nexusflow.modules.durable_runtime.graph_debug import (
    GraphDebugEventBatch,
    GraphDebugReconnectState,
    GraphDebugRuntimeEvent,
    GraphDebugStatusState,
    GraphDecisionRoute,
    GraphFrontierState,
)
from nexusflow.modules.durable_runtime.types import DebugStepOutput, Snapshot
from nexusflow.modules.identity_environments.types import Environment
from nexusflow.modules.project_versioning.repository import SQLiteProjectRepository
from nexusflow.modules.project_versioning.types import ProjectContent
from nexusflow.tests.graph_contracts import loader
from nexusflow.tests.runtime.test_graph_support import SCOPE

PROJECT = "mvp-slice"
API = loader.load("api_responses.json")
GOLDEN = loader.load("expected_debug_events.json")


class Authorization:
    def authorize(self, scope, permission, project):  # noqa: ANN001, ANN201
        return "alice"


class Readiness:
    def __init__(self) -> None:
        self.versions: list[str] = []

    def validate(self, scope, release, request):  # noqa: ANN001, ANN201
        self.versions.append(request.runtime_version)
        return ()

    def retain(self, scope, release, usage):  # noqa: ANN001, ANN201
        pass


class GraphRuntime:
    """Returns the mid-fork golden state; tests tamper with one field at a time."""

    def __init__(self) -> None:
        self.plan: GraphPlan | None = None
        self.frontier = GraphFrontierState("node_id_ascending", "audit", ("audit",), ("approve",))
        self.route = ("review", 1)
        self.snapshot_override: dict[str, object] = {}
        self.event_override: dict[str, object] = {}

    def snapshot(self) -> Snapshot:
        assert self.plan is not None
        base = Snapshot(
            self.plan.binding.release_id,
            self.plan.definition_digest,
            GRAPH_RUNTIME_VERSION,
            "audit",
            "paused",
            3,
            ("fetch", "fork", "route", "start"),
        )
        return replace(base, **self.snapshot_override)  # type: ignore[arg-type]

    async def start(self, placement, execution_id, plan):  # noqa: ANN001, ANN201
        self.plan = plan
        return "run-1"

    async def graph_status(self, placement, execution_id, run_id):  # noqa: ANN001, ANN201
        return GraphDebugStatusState(self.snapshot(), self.frontier)

    async def graph_reconnect(self, placement, execution_id, run_id):  # noqa: ANN001, ANN201
        return GraphDebugReconnectState(self.snapshot(), (), 1, 17, self.frontier)

    async def graph_events(self, placement, execution_id, run_id, query):  # noqa: ANN001, ANN201
        source = GOLDEN["events"][:17][query.after : query.after + query.limit]
        events = tuple(
            GraphDebugRuntimeEvent(
                **{**item, "branch_path": tuple(item["branch_path"]), **self.event_override}
            )
            for item in source
        )
        next_after = events[-1].sequence if events else query.after
        return GraphDebugEventBatch(
            self.snapshot(), events, 1, 17, next_after, next_after < 17, False
        )

    async def decision_route(self, placement, execution_id, run_id, node_id):  # noqa: ANN001, ANN201
        port, index = self.route
        return GraphDecisionRoute(self.snapshot(), node_id, port, index)

    async def step_output(self, placement, execution_id, run_id, node_id):  # noqa: ANN001, ANN201
        output = {"operation_id": "http-1", "status_code": 200, "execution_mode": "mock"}
        return DebugStepOutput(self.snapshot(), node_id, json.dumps(output))


@pytest.fixture
def setup(tmp_path):
    projects = SQLiteProjectRepository(tmp_path / "projects.db")
    content = ProjectContent.model_validate_json(json.dumps(loader.load("project.json")["content"]))
    projects.create(SCOPE, PROJECT, "MVP", content.model_dump_json(), "Initial", "alice")
    repository = SQLiteDebugSessionRepository(tmp_path / "debug.db")
    runtime, readiness = GraphRuntime(), Readiness()
    service = DebugSessionService(
        repository,
        projects,
        Authorization(),
        runtime,
        Environment(SCOPE, "default", "debug-queue"),
        readiness,
    )
    yield service, runtime, readiness, repository
    repository.close()
    projects.close()


def request(**changes: object) -> DebugStart:
    values: dict[str, object] = {
        "operation_id": "op-1",
        "source_revision": 1,
        "workflow_id": "mvp-slice",
        "configuration_revision": "local-v1",
        "input": loader.load("inputs.json")["review"],
        "mode": "real",
        "runtime_version": GRAPH_RUNTIME_VERSION,
    }
    return DebugStart(**{**values, **changes})  # type: ignore[arg-type]


def test_legacy_start_requests_keep_their_serialized_bytes():
    legacy = request(runtime_version=None)
    assert "runtime_version" not in legacy.model_dump(mode="json")
    assert "runtime_version" not in legacy.model_dump_json()
    assert DebugStart.model_validate_json(legacy.model_dump_json()) == legacy
    graph = request()
    assert graph.model_dump(mode="json")["runtime_version"] == GRAPH_RUNTIME_VERSION
    assert DebugStart.model_validate_json(graph.model_dump_json()) == graph


@pytest.mark.asyncio
async def test_graph_session_persists_a_graph_plan_and_serves_frontier_reads(setup):
    service, runtime, readiness, repository = setup
    session = await service.start(SCOPE, PROJECT, request(breakpoints=("audit",)))
    assert isinstance(runtime.plan, GraphPlan) and runtime.plan.breakpoints == ("audit",)
    assert readiness.versions == [GRAPH_RUNTIME_VERSION]
    stored = repository.get(SCOPE, PROJECT, session.session_id)
    assert stored.plan == runtime.plan and stored.request.runtime_version == GRAPH_RUNTIME_VERSION
    status = await service.status(SCOPE, PROJECT, session.session_id)
    assert isinstance(status, GraphDebugStatus)
    assert status.frontier.model_dump(mode="json") == API["debug_status"]["frontier"]
    reconnect = await service.reconnect(SCOPE, PROJECT, session.session_id)
    assert isinstance(reconnect, GraphDebugReconnect) and reconnect.next_after == 17
    page = await service.list_events(SCOPE, PROJECT, session.session_id)
    assert [event.model_dump(mode="json") for event in page.events] == GOLDEN["events"][:17]
    frozen = GraphDebugEvents.model_validate_json(page.model_dump_json())
    assert frozen.model_dump(mode="json") == page.model_dump(mode="json")
    route = await service.inspect_route(SCOPE, PROJECT, session.session_id, "route")
    assert (route.port, route.rule_index) == ("review", 1)
    output = await service.inspect_output(SCOPE, PROJECT, session.session_id, "fetch")
    assert output.values == {"execution_mode": "mock", "operation_id": "http-1", "status_code": 200}


@pytest.mark.asyncio
async def test_graph_breakpoints_and_compile_are_bound_to_gated_steps(setup):
    service, runtime, _, _ = setup
    for target in ("fork", "join", "start", "done"):
        with pytest.raises(DebugError) as error:
            await service.start(
                SCOPE, PROJECT, request(operation_id=f"op-{target}", breakpoints=(target,))
            )
        assert error.value.code == "incompatible_release"
    session = await service.start(SCOPE, PROJECT, request(breakpoints=("route",)))
    assert runtime.plan is not None and runtime.plan.breakpoints == ("route",)
    assert session.state == "started"


@pytest.mark.parametrize(
    ("attribute", "value"),
    [
        ("frontier", GraphFrontierState("node_id_ascending", "audit", ("audit",), ("fork",))),
        ("frontier", GraphFrontierState("node_id_ascending", "approve", ("audit",), ("approve",))),
        ("frontier", GraphFrontierState("node_id_ascending", "audit", ("audit", "audit"), ())),
        ("frontier", GraphFrontierState("reverse", "audit", ("audit",), ())),
        ("snapshot_override", {"node_id": "fetch"}),
        ("snapshot_override", {"completed_nodes": ("start", "fetch")}),
        ("snapshot_override", {"completed_nodes": ("ghost", "start")}),
        ("snapshot_override", {"runtime_version": "other"}),
    ],
)
@pytest.mark.asyncio
async def test_tampered_status_is_rejected(setup, attribute, value):
    service, runtime, _, _ = setup
    session = await service.start(SCOPE, PROJECT, request())
    setattr(runtime, attribute, value)
    with pytest.raises(DebugError) as error:
        await service.status(SCOPE, PROJECT, session.session_id)
    assert error.value.code == "unavailable"


@pytest.mark.parametrize(
    "override",
    [{"branch_path": ("ghost",)}, {"port": "review"}, {"node_id": "ghost"}, {"kind": "unknown"}],
)
@pytest.mark.asyncio
async def test_tampered_events_are_rejected(setup, override):
    service, runtime, _, _ = setup
    session = await service.start(SCOPE, PROJECT, request())
    runtime.event_override = override
    with pytest.raises(DebugError) as error:
        await service.list_events(SCOPE, PROJECT, session.session_id)
    assert error.value.code == "unavailable"


@pytest.mark.parametrize("route", [("review", 0), ("auto", 1), ("auto", 0), ("ghost", None)])
@pytest.mark.asyncio
async def test_routes_the_frozen_rules_could_not_produce_are_rejected(setup, route):
    service, runtime, _, _ = setup
    session = await service.start(SCOPE, PROJECT, request())
    runtime.route = route
    with pytest.raises(DebugError) as error:
        await service.inspect_route(SCOPE, PROJECT, session.session_id, "route")
    assert error.value.code == "unavailable"


@pytest.mark.asyncio
async def test_route_inspection_needs_a_completed_graph_decision(setup):
    service, runtime, _, _ = setup
    session = await service.start(SCOPE, PROJECT, request())
    for node_id, code in (
        ("fetch", "conflict"),
        ("ghost", "not_found"),
        ("bad id", "invalid_request"),
    ):
        with pytest.raises(DebugError) as error:
            await service.inspect_route(SCOPE, PROJECT, session.session_id, node_id)
        assert error.value.code == code
    runtime.snapshot_override = {"completed_nodes": ("fetch", "start"), "node_id": "route"}
    runtime.frontier = GraphFrontierState("node_id_ascending", "route", ("route",), ())
    with pytest.raises(DebugError) as pending:
        await service.inspect_route(SCOPE, PROJECT, session.session_id, "route")
    assert pending.value.code == "unavailable"
