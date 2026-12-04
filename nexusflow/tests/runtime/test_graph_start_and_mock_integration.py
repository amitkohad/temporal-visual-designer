"""Real-Temporal start routing (RT-T03q) and real mock-mode HTTP dispatch (F08-T05t) for `graph.v1`.

The HTTP mock path uses the real `HTTPMockExecutor` with live connector ports forbidden. Approval
tasks use fake human-task ports only for the routing test; no production provider is exercised.
"""

import asyncio
import json
import os
import shutil
from pathlib import Path
from unittest.mock import AsyncMock

import pytest
import pytest_asyncio
from temporalio import activity
from temporalio.client import WorkflowFailureError
from temporalio.exceptions import ApplicationError
from temporalio.testing import WorkflowEnvironment
from temporalio.worker import Replayer, Worker

from nexusflow.contracts.graph import GRAPH_HTTP_ACTIVITY_TYPE
from nexusflow.modules.connectors.activity import HTTPJSONActivityAdapter
from nexusflow.modules.connectors.execution import HTTPAttemptExecutor
from nexusflow.modules.connectors.mock_authorization import ExplicitDevHTTPMockPolicy
from nexusflow.modules.connectors.mock_execution import HTTPMockExecutor
from nexusflow.modules.connectors.mock_scenarios import StaticHTTPMockScenarios, scenario_digest
from nexusflow.modules.connectors.mock_types import HTTPMockScenario
from nexusflow.modules.connectors.resolver import AsyncIPv4Resolver
from nexusflow.modules.connectors.temporal_graph_mocks import GraphHTTPJSONMockActivities
from nexusflow.modules.connectors.temporal_mocks import HTTPJSONMockActivities
from nexusflow.modules.connectors.transport import PinnedHTTPTransport
from nexusflow.modules.connectors.transport_types import HTTPAttemptRequest
from nexusflow.modules.durable_runtime.graph_preflight import compile_graph_plan
from nexusflow.modules.durable_runtime.graph_starts import (
    AsyncRoutedStartService,
    GraphStartDispatcher,
    GraphStartReceipt,
    SQLiteGraphStartRepository,
)
from nexusflow.modules.durable_runtime.graph_types import GraphExecutionResult
from nexusflow.modules.durable_runtime.graph_worker import graph_worker_options
from nexusflow.modules.durable_runtime.graph_workflow import GraphWorkflow
from nexusflow.modules.durable_runtime.starts import (
    SQLiteStartRepository,
    StartError,
    StartReceipt,
    StartRequest,
)
from nexusflow.modules.durable_runtime.temporal_starts import (
    SQLiteDispatchJournal,
    TemporalStartDispatcher,
)
from nexusflow.modules.durable_runtime.types import ActivityCall, ReleaseBinding
from nexusflow.tests.runtime.test_graph_support import (
    SCOPE,
    binding,
    make_rig,
    states,
    wait_for,
    workflow_text,
)

pytestmark = [pytest.mark.integration, pytest.mark.asyncio(loop_scope="module")]
FIXTURES = Path(__file__).parents[1] / "fixtures"


@pytest_asyncio.fixture(scope="module", loop_scope="module")
async def graph_env():
    executable = os.environ.get("NEXUSFLOW_TEMPORAL_CLI") or shutil.which("temporal")
    async with await WorkflowEnvironment.start_local(
        dev_server_existing_path=executable, ui=False
    ) as env:
        yield env


class OpenAuthorization:
    def authorize(self, scope, project):
        pass


class Releases:
    """Graph release for the golden workflow id, a proof.v1 release for everything else."""

    def __init__(self) -> None:
        proof = json.loads((FIXTURES / "purchasing.workflow.json").read_text())
        self.proof_text = json.dumps(proof)
        self.proof_id = proof["workflow_id"]
        self.proof_binding = ReleaseBinding(
            "local-demo", "dev", "release-a", "sha256:" + "a" * 64, "cfg-a"
        )

    def resolve(self, scope, project, workflow):
        if workflow == self.proof_id:
            return self.proof_binding, self.proof_text
        return binding(), workflow_text()


async def test_start_boundary_routes_by_release_runtime_version(graph_env, tmp_path):
    client = graph_env.client
    rig = make_rig(client, tmp_path)
    queue = rig.queue
    journal = SQLiteDispatchJournal(tmp_path / "dispatch.db")
    proof_repository = SQLiteStartRepository(tmp_path / "proof-starts.db")
    graph_repository = SQLiteGraphStartRepository(tmp_path / "graph-starts.db")
    releases = Releases()
    service = AsyncRoutedStartService(
        proof_repository,
        graph_repository,
        OpenAuthorization(),
        releases,
        TemporalStartDispatcher(client, journal, SCOPE, queue),
        GraphStartDispatcher(client, journal, SCOPE, queue),
    )
    graph_request = StartRequest(SCOPE, "hr", "mvp-slice", "start-1", json.dumps({"amount": 50}))
    proof_request = StartRequest(SCOPE, "hr", releases.proof_id, "start-2")
    try:
        graph_receipt = await service.start(graph_request)
        assert isinstance(graph_receipt, GraphStartReceipt) and graph_receipt.dispatched
        assert graph_receipt.plan.binding.runtime_version == "graph.v1"
        assert await service.start(graph_request) == graph_receipt
        with pytest.raises(StartError) as conflict:
            await service.start(StartRequest(SCOPE, "hr", "mvp-slice", "start-1", '{"amount":51}'))
        assert conflict.value.code == "conflict"
        proof_receipt = await service.start(proof_request)
        assert isinstance(proof_receipt, StartReceipt) and proof_receipt.dispatched
        assert proof_receipt.execution_id != graph_receipt.execution_id
        assert service.execution(SCOPE, "hr", graph_receipt.execution_id) == graph_receipt
        assert service.execution(SCOPE, "hr", proof_receipt.execution_id) == proof_receipt
        assert service.execution(SCOPE, "other", graph_receipt.execution_id) is None

        graph_handle = client.get_workflow_handle(
            graph_receipt.execution_id, result_type=GraphExecutionResult
        )
        proof_handle = client.get_workflow_handle(proof_receipt.execution_id)
        assert (await graph_handle.describe()).workflow_type == "NexusFlowGraphV1"
        assert (await proof_handle.describe()).workflow_type == "NexusFlowProofV1"
        # Plan compiled from the golden workflow with the decision input: the auto route.
        async with Worker(client, task_queue=queue, **graph_worker_options(http=rig.http)):
            result = await asyncio.wait_for(graph_handle.result(), timeout=30)
        assert result.decisions == {"route": "auto"}
        assert result.completed_nodes == ("start", "fetch", "route", "stopped")
        await Replayer(workflows=[GraphWorkflow]).replay_workflow(
            await graph_handle.fetch_history()
        )
    finally:
        proof_repository.close()
        graph_repository.close()
        journal.close()


async def test_routed_service_rejects_unresolvable_graph_release(tmp_path):
    class Broken(Releases):
        def resolve(self, scope, project, workflow):
            return binding(), workflow_text().replace('"decision"', '"loop"')

    service = AsyncRoutedStartService(
        SQLiteStartRepository(tmp_path / "p.db"),
        SQLiteGraphStartRepository(tmp_path / "g.db"),
        OpenAuthorization(),
        Broken(),
        AsyncMock(),
        AsyncMock(),
    )
    with pytest.raises(StartError) as error:
        await service.start(StartRequest(SCOPE, "hr", "mvp-slice", "k", '{"amount": 1}'))
    assert error.value.code == "invalid_input"


@pytest.fixture
def forbid_live_connector_ports(monkeypatch):
    sentinels = []
    for owner, name in (
        (HTTPAttemptExecutor, "execute"),
        (PinnedHTTPTransport, "send"),
        (AsyncIPv4Resolver, "resolve_ipv4"),
    ):
        sentinel = AsyncMock(side_effect=AssertionError("Mock dispatch must never use live ports"))
        monkeypatch.setattr(owner, name, sentinel)
        sentinels.append(sentinel)
    yield
    for sentinel in sentinels:
        sentinel.assert_not_called()


class WorkerAuthorization:
    def __init__(self) -> None:
        self.calls: list[tuple] = []

    def authorize(self, scope, permission, connection_id):
        self.calls.append((scope, permission, connection_id))
        assert scope == SCOPE and permission == "worker.execute" and connection_id == "hr-api"
        return "worker-1"


def mock_plan(status: int = 200):
    scenario = HTTPMockScenario(
        SCOPE,
        "hr-api",
        "v1",
        "/employees/status",
        HTTPAttemptRequest(method="GET"),
        status,
        (("x-provider-private", "never-history"),),
        b"never-history-body",
    )
    value = json.loads(workflow_text())
    for node in value["nodes"]:
        if node["node_id"] == "fetch":
            node["input_mapping"]["fixture_digest"] = scenario_digest(scenario)
    return scenario, value


async def test_real_mock_executor_runs_the_graph_http_node_without_live_ports(
    graph_env, tmp_path, forbid_live_connector_ports
):
    scenario, value = mock_plan()
    plan = compile_graph_plan(json.dumps(value), binding(), SCOPE, inputs={"amount": 50})
    worker_auth = WorkerAuthorization()
    adapter = HTTPJSONActivityAdapter(
        mock=HTTPMockExecutor(
            ExplicitDevHTTPMockPolicy(worker_auth, (SCOPE,)), StaticHTTPMockScenarios((scenario,))
        )
    )
    client = graph_env.client
    rig = make_rig(client, tmp_path)
    http = GraphHTTPJSONMockActivities(adapter, SCOPE, client.namespace, rig.queue)
    async with Worker(client, task_queue=rig.queue, **graph_worker_options(http=http)):
        handle = await rig.start(plan)
        result = await asyncio.wait_for(handle.result(), timeout=30)
    output = json.loads(result.activity_outputs["fetch"])
    assert output["status_code"] == 200 and output["execution_mode"] == "mock"
    assert output["operation_id"].startswith("http-")
    assert result.decisions == {"route": "auto"}
    assert worker_auth.calls
    history = (await handle.fetch_history()).to_json()
    assert "never-history" not in history
    await Replayer(workflows=[GraphWorkflow]).replay_workflow(await handle.fetch_history())


async def test_graph_mock_activity_refuses_live_mode_and_fixture_mismatch(
    graph_env, tmp_path, forbid_live_connector_ports
):
    scenario, value = mock_plan()
    for node in value["nodes"]:
        if node["node_id"] == "fetch":
            node["input_mapping"]["fixture_digest"] = "sha256:" + "0" * 64
    plan = compile_graph_plan(json.dumps(value), binding(), SCOPE, inputs={"amount": 50})
    adapter = HTTPJSONActivityAdapter(
        mock=HTTPMockExecutor(
            ExplicitDevHTTPMockPolicy(WorkerAuthorization(), (SCOPE,)),
            StaticHTTPMockScenarios((scenario,)),
        )
    )
    client = graph_env.client
    rig = make_rig(client, tmp_path)
    http = GraphHTTPJSONMockActivities(adapter, SCOPE, client.namespace, rig.queue)
    async with Worker(client, task_queue=rig.queue, **graph_worker_options(http=http)):
        handle = await rig.start(plan)
        with pytest.raises(WorkflowFailureError):
            await asyncio.wait_for(handle.result(), timeout=30)
        progress = await wait_for(handle, lambda p: p.run_state == "failed")
    assert states(progress)["fetch"] == "failed"
    assert states(progress)["route"] == "skipped"


class RetryAfterMockResponse(GraphHTTPJSONMockActivities):
    operation_ids: list[str]
    attempts: list[int]

    @activity.defn(name=GRAPH_HTTP_ACTIVITY_TYPE)
    async def dispatch_graph(self, call: ActivityCall) -> str:
        output = await HTTPJSONMockActivities.dispatch(self, call)
        self.operation_ids.append(json.loads(output)["operation_id"])
        self.attempts.append(activity.info().attempt)
        if activity.info().attempt == 1:
            raise ApplicationError("Synthetic infrastructure failure after mock response")
        return output


async def test_retry_after_a_delivered_mock_response_keeps_the_operation_identity(
    graph_env, tmp_path, forbid_live_connector_ports
):
    scenario, value = mock_plan()
    next(n for n in value["nodes"] if n["node_id"] == "fetch")["policy"]["maximum_attempts"] = 2
    plan = compile_graph_plan(json.dumps(value), binding(), SCOPE, inputs={"amount": 50})
    adapter = HTTPJSONActivityAdapter(
        mock=HTTPMockExecutor(
            ExplicitDevHTTPMockPolicy(WorkerAuthorization(), (SCOPE,)),
            StaticHTTPMockScenarios((scenario,)),
        )
    )
    client = graph_env.client
    rig = make_rig(client, tmp_path)
    http = RetryAfterMockResponse(adapter, SCOPE, client.namespace, rig.queue)
    http.operation_ids, http.attempts = [], []
    async with Worker(client, task_queue=rig.queue, **graph_worker_options(http=http)):
        handle = await rig.start(plan)
        result = await asyncio.wait_for(handle.result(), timeout=30)
    assert http.attempts == [1, 2]
    assert len(set(http.operation_ids)) == 1
    assert json.loads(result.activity_outputs["fetch"])["operation_id"] == http.operation_ids[0]
