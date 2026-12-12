"""Real ASGI/SQLite/signed-token requests for the composed `graph.v1` slice (NF-T015j).

The Temporal runtime is a fake port: these tests prove API composition (palette, authoring,
activation preflight, routed start, status and progress routes), not a real worker.
"""

import asyncio
import json
from dataclasses import replace
from datetime import UTC, datetime

import pytest
from fastapi.testclient import TestClient

from nexusflow.apps.api import create_app
from nexusflow.apps.api_backend import ApiBackend
from nexusflow.apps.graph_readiness import RoutedActivationReadiness
from nexusflow.apps.local_schedules import LocalScheduleFireAuthorization
from nexusflow.contracts.graph import HTTP_JSON_ACTIVITY_REF
from nexusflow.modules.connectors.mock_repository import SQLiteHTTPMockScenarios
from nexusflow.modules.durable_runtime.form_starts import SQLiteFormStartRepository
from nexusflow.modules.durable_runtime.graph_progress import pending_progress
from nexusflow.modules.durable_runtime.graph_progress_reader import ProgressUnavailable
from nexusflow.modules.durable_runtime.graph_starts import (
    AsyncRoutedStartService,
    SQLiteGraphStartRepository,
)
from nexusflow.modules.durable_runtime.schedules import (
    AsyncScheduleService,
    SQLiteScheduleRepository,
)
from nexusflow.modules.durable_runtime.starts import AsyncStartService
from nexusflow.modules.durable_runtime.webhooks import SQLiteWebhookRepository
from nexusflow.modules.package_promotion.readiness import ProofActivationReadiness
from nexusflow.modules.package_promotion.types import ActivationRequest
from nexusflow.tests.api.test_api import BASE, Runtime, api, create, publish_activate  # noqa: F401
from nexusflow.tests.graph_contracts import composition, loader
from nexusflow.tests.identity.test_service import identity  # noqa: F401
from nexusflow.tests.runtime.test_form_starts import FORM


def grant_fixture_administrator(repository, grant):
    admin = replace(grant, grant_id="fixture-admin", role="organization_administrator")
    repository.save_grant(admin, expected_revision=0)


CAPABILITIES = frozenset({"connector.http.json.v1"})


class GraphRuntime(Runtime):
    def __init__(self):
        super().__init__()
        self.graph_plans = {}
        self.unavailable = False

    async def graph_dispatcher(self, placement):
        self.placements.append(placement)
        return GraphDispatcher(self)

    async def graph_progress(self, placement, plan, execution_id, dispatched):
        if self.unavailable:
            raise ProgressUnavailable("Progress is temporarily unavailable")
        return pending_progress(plan, execution_id)


class GraphDispatcher:
    def __init__(self, runtime):
        self.runtime = runtime

    async def start(self, execution_id, plan):
        self.runtime.graph_plans.setdefault(execution_id, plan)

    async def snapshot(self, placement, execution_id):
        raise AssertionError("graph snapshots come from the runtime gateway")


@pytest.fixture
def slice_api(api, tmp_path):  # noqa: F811
    original, backend, data, _runtime = api
    repository, scope, grant, _, _ = data
    grant_fixture_administrator(repository, grant)
    fixtures = SQLiteHTTPMockScenarios(tmp_path / "fixtures.db")
    graph_starts = SQLiteGraphStartRepository(tmp_path / "graph-starts.db")
    schedules = SQLiteScheduleRepository(tmp_path / "schedules.db")
    webhooks = SQLiteWebhookRepository(tmp_path / "webhooks.db")
    form_starts = SQLiteFormStartRepository(tmp_path / "form-starts.db")
    runtime = GraphRuntime()
    composed = replace(
        backend,
        runtime=runtime,
        mock_fixtures=fixtures,
        mock_fixture_dev_scopes=(scope,),
        graph_starts=graph_starts,
        graph_capabilities=CAPABILITIES,
        schedules=schedules,
        webhooks=webhooks,
        form_starts=form_starts,
    )
    with TestClient(create_app(composed), raise_server_exceptions=False) as client:
        client.headers.update(original.headers)
        yield client, composed, data, runtime
    fixtures.close()
    graph_starts.close()
    schedules.close()
    webhooks.close()
    form_starts.close()


def put_fixture(client):
    def put(connection_id, body):
        response = client.put(
            f"{BASE}/connections/{connection_id}/revisions/v1/mock-fixture", json=body
        )
        assert response.status_code in {200, 201}, response.text
        return response.json()["fixture_digest"]

    return put


def create_slice(client, project=None):
    project = project or composition.slice_project(put_fixture(client))
    response = client.post(BASE + "/projects", json=project)
    assert response.status_code == 201, response.text
    return project


def release(client, project_id=composition.PROJECT_ID, key="release-1"):
    response = client.post(
        f"{BASE}/projects/{project_id}/releases",
        json={"source_revision": 1, "idempotency_key": key},
    )
    assert response.status_code == 201, response.text
    return response.json()["release_id"]


def activate(client, release_id, runtime_version="graph.v1", operation="activate-graph"):
    return client.post(
        f"{BASE}/projects/{composition.PROJECT_ID}/activation",
        json={
            "project_id": composition.PROJECT_ID,
            "release_id": release_id,
            "operation_id": operation,
            "configuration_revision": "cfg-1",
            "expected_revision": 0,
            "runtime_version": runtime_version,
        },
    )


def start(client, key="run-1", amount=2500):
    return client.post(
        f"{BASE}/projects/{composition.PROJECT_ID}/executions",
        json={
            "workflow_id": composition.WORKFLOW_ID,
            "idempotency_key": key,
            "input": {"amount": amount},
        },
    )


def test_activities_route_lists_the_dev_builtin_first_with_stable_paging(slice_api):
    client, _, _, _ = slice_api
    listed = client.get(BASE + "/activities")
    assert listed.status_code == 200, listed.text
    (entry,) = listed.json()
    assert entry["reference"] == HTTP_JSON_ACTIVITY_REF.model_dump(mode="json")
    assert entry["state"] == "published" and entry["publisher_id"] == "nexus-flow-builtin"
    manifest = json.loads(entry["manifest_json"])
    assert manifest["builtin"] is True and "files" not in manifest
    assert manifest["descriptor"]["activity_ref"] == entry["reference"]
    assert client.get(BASE + "/activities?query=zzz-none").json() == []
    assert len(client.get(BASE + "/activities?query=http&limit=1").json()) == 1
    assert client.get(BASE + "/activities?offset=1").json() == []


def test_activities_paging_offsets_the_catalog_past_the_builtin(slice_api, monkeypatch):
    client, _, _, _ = slice_api
    seen = []

    class Catalog:
        def search(self, scope, query="", limit=50, offset=0):
            seen.append((query, limit, offset))
            return ()

    monkeypatch.setattr(ApiBackend, "catalog_service", lambda self, authorization: Catalog())
    client.get(BASE + "/activities?limit=10&offset=0")
    client.get(BASE + "/activities?limit=10&offset=1")
    client.get(BASE + "/activities?limit=10&offset=11")
    client.get(BASE + "/activities?limit=1&offset=0")
    assert seen == [("", 9, 0), ("", 10, 0), ("", 10, 10)]


def test_activities_route_requires_authentication(slice_api):
    client, _, _, _ = slice_api
    del client.headers["authorization"]
    assert client.get(BASE + "/activities").status_code == 401


def test_slice_project_validates_and_invalid_variants_are_located(slice_api):
    client, _, _, _ = slice_api
    project = create_slice(client)
    valid = client.post(
        f"{BASE}/projects/{composition.PROJECT_ID}/validation", json={"content": project["content"]}
    )
    assert valid.status_code == 200 and valid.json() == [], valid.text
    for name in loader.invalid_names():
        content = loader.load(f"invalid/{name}.json")["content"]
        response = client.post(
            f"{BASE}/projects/{composition.PROJECT_ID}/validation", json={"content": content}
        )
        assert response.status_code == 200, response.text
        expected = {item["code"] for item in loader.load("invalid/expected.json")[name]["issues"]}
        assert expected <= {item["code"] for item in response.json()}, name


def test_graph_release_activates_starts_and_reports_progress(slice_api):
    client, backend, _, runtime = slice_api
    create_slice(client)
    released = release(client)
    activated = activate(client, released)
    assert activated.status_code == 200, activated.text
    assert activated.json()["runtime_version"] == "graph.v1"
    accepted = start(client)
    assert accepted.status_code == 202, accepted.text
    assert start(client).json() == accepted.json()
    assert len(runtime.graph_plans) == 1 and runtime.plans == {}
    execution = accepted.json()["execution_id"]
    plan = runtime.graph_plans[execution]
    assert plan.binding.runtime_version == "graph.v1"
    assert backend.graph_starts.execution(plan_scope(backend), composition.PROJECT_ID, execution)
    progress = client.get(
        f"{BASE}/projects/{composition.PROJECT_ID}/executions/{execution}/progress"
    )
    assert progress.status_code == 200, progress.text
    assert progress.json()["execution_id"] == execution
    assert progress.json()["release_id"] == released
    assert len(progress.content) <= 16384 and "2500" not in progress.text
    assert progress.headers["cache-control"] == "no-store"


def plan_scope(backend):
    return backend.identity.repository.environments("acme")[0].scope


def test_progress_route_is_authorized_scoped_and_graph_only(slice_api):
    client, backend, data, runtime = slice_api
    create_slice(client)
    activate(client, release(client))
    execution = start(client).json()["execution_id"]
    path = f"{BASE}/projects/{composition.PROJECT_ID}/executions/{execution}/progress"
    assert client.get(path.replace(execution, "nf-missing")).status_code == 404
    assert client.get(f"{BASE}/projects/other/executions/{execution}/progress").status_code == 404
    runtime.unavailable = True
    assert client.get(path).status_code == 503
    runtime.unavailable = False
    unauthenticated = client.get(path, headers={"authorization": ""})
    assert unauthenticated.status_code == 401
    repository, scope, grant, _, _ = data
    repository.revoke_grant(scope, grant.grant_id, expected_revision=1)
    assert client.get(path).status_code == 403
    assert client.get(path.replace("/dev/", "/uat/")).status_code == 403


def test_progress_route_does_not_serve_proof_executions(slice_api):
    client, _, _, runtime = slice_api
    publish_activate(client)
    started = client.post(
        BASE + "/projects/hr/executions",
        json={"workflow_id": "onboarding", "idempotency_key": "proof-run"},
    )
    assert started.status_code == 202, started.text
    execution = started.json()["execution_id"]
    assert execution in runtime.plans
    assert client.get(f"{BASE}/projects/hr/executions/{execution}").status_code == 200
    assert client.get(f"{BASE}/projects/hr/executions/{execution}/progress").status_code == 404


def readiness(backend, **overrides):
    return RoutedActivationReadiness(
        ProofActivationReadiness(backend.catalog, backend.capabilities, backend.configurations),
        backend.configurations,
        graph_capabilities=overrides.get("graph_capabilities", backend.graph_capabilities),
        mock_fixtures=overrides.get("mock_fixtures", backend.mock_fixtures),
    )


def activation_request(release_id, runtime_version):
    return ActivationRequest(
        project_id=composition.PROJECT_ID,
        release_id=release_id,
        operation_id="check",
        configuration_revision="cfg-1",
        expected_revision=0,
        runtime_version=runtime_version,
    )


def test_readiness_names_missing_capability_and_missing_fixture_pins(slice_api):
    client, backend, _, _ = slice_api
    create_slice(client)
    released = release(client)
    record = backend.projects.release(plan_scope(backend), composition.PROJECT_ID, released)
    request = activation_request(released, "graph.v1")
    assert readiness(backend).validate(record.scope, record, request) == ()

    issues = readiness(backend, graph_capabilities=frozenset()).validate(
        record.scope, record, request
    )
    assert [(issue.path, issue.code) for issue in issues] == [
        ("/runtime_version", "missing_capability"),
        ("/artifacts/0", "incompatible_activity"),
    ]
    issues = readiness(backend, mock_fixtures=None).validate(record.scope, record, request)
    assert [issue.code for issue in issues] == ["missing_fixture", "missing_fixture"]
    assert all(issue.path.endswith("/input_mapping/fixture_digest") for issue in issues)


def test_wrong_fixture_pin_and_missing_fixture_block_activation_over_http(slice_api):
    client, backend, _, runtime = slice_api
    project = composition.slice_project(put_fixture(client))
    nodes = {node["node_id"]: node for node in project["content"]["workflows"][0]["nodes"]}
    nodes["fetch"]["input_mapping"]["fixture_digest"] = "sha256:" + "0" * 64
    nodes["audit"]["input_mapping"]["connection_id"] = "never-installed"
    project["content"]["connections"].append(
        {**project["content"]["connections"][0], "connection_id": "never-installed"}
    )
    create_slice(client, project)
    released = release(client)
    record = backend.projects.release(plan_scope(backend), composition.PROJECT_ID, released)
    issues = readiness(backend).validate(
        record.scope, record, activation_request(released, "graph.v1")
    )
    by_node = {record_node_id(project, issue.path): issue.code for issue in issues}
    assert by_node == {"fetch": "fixture_mismatch", "audit": "missing_fixture"}
    refused = activate(client, released)
    assert refused.status_code == 422, refused.text
    current = client.get(f"{BASE}/projects/{composition.PROJECT_ID}/activation").json()
    assert current["release_id"] is None and current["revision"] == 0
    assert start(client).status_code != 202 and runtime.graph_plans == {}


def record_node_id(project, path):
    index = int(path.split("/")[4])
    return project["content"]["workflows"][0]["nodes"][index]["node_id"]


def test_graph_release_is_not_activatable_as_proof_and_proof_is_unchanged(slice_api):
    client, _, _, _ = slice_api
    create_slice(client)
    refused = activate(client, release(client), runtime_version="proof.v1")
    assert refused.status_code == 422, refused.text
    assert (
        client.get(f"{BASE}/projects/{composition.PROJECT_ID}/activation").json()["release_id"]
        is None
    )
    assert publish_activate(client)
    activation = client.get(BASE + "/projects/hr/activation").json()
    assert activation["runtime_version"] == "proof.v1"


def test_without_a_graph_runtime_graph_activation_and_starts_fail_closed(
    api,  # noqa: F811
    tmp_path,
):
    original, backend, data, _ = api
    repository, scope, grant, _, _ = data
    grant_fixture_administrator(repository, grant)
    fixtures = SQLiteHTTPMockScenarios(tmp_path / "fixtures.db")
    plain = replace(backend, mock_fixtures=fixtures, mock_fixture_dev_scopes=(scope,))
    with TestClient(create_app(plain), raise_server_exceptions=False) as client:
        client.headers.update(original.headers)
        create_slice(client)
        refused = activate(client, release(client))
        assert refused.status_code == 422, refused.text
        assert start(client).status_code != 202
        assert create(client, "hr").status_code == 201
    fixtures.close()


class FixedClock:
    def __init__(self, instant: datetime):
        self.instant = instant

    def now(self):
        return self.instant


def _webhook_stamp() -> str:
    return str(int(datetime.now(UTC).timestamp()))


def test_webhook_form_and_schedule_paths_route_by_runtime_version(slice_api):
    """NF-T015j-c: ingress starts follow the active release runtime, not proof-only."""
    client, backend, _data, runtime = slice_api
    create_slice(client)
    released = release(client)
    assert activate(client, released).status_code == 200

    created = client.post(
        f"{BASE}/projects/{composition.PROJECT_ID}/webhooks",
        json={
            "webhook_id": "slice-hook",
            "workflow_id": composition.WORKFLOW_ID,
            "secret": "s3cret",
        },
    )
    assert created.status_code == 201, created.text
    delivered = client.post(
        f"{BASE}/webhooks/slice-hook/deliver",
        headers={
            "X-Nexusflow-Webhook-Secret": "s3cret",
            "X-Nexusflow-Timestamp": _webhook_stamp(),
            "X-Nexusflow-Delivery-Id": "delivery-graph-1",
        },
        json={"input": {"amount": 2500}},
    )
    assert delivered.status_code == 202, delivered.text
    webhook_execution = delivered.json()["execution_id"]
    assert webhook_execution in runtime.graph_plans
    assert webhook_execution not in runtime.plans
    assert runtime.graph_plans[webhook_execution].binding.runtime_version == "graph.v1"
    assert delivered.json()["release_id"] == released

    form = client.post(
        f"{BASE}/projects/{composition.PROJECT_ID}/form-starts",
        json={
            "form_start_id": "slice-form",
            "workflow_id": composition.WORKFLOW_ID,
            "form_definition": FORM,
        },
    )
    assert form.status_code == 201, form.text
    submitted = client.post(
        f"{BASE}/projects/{composition.PROJECT_ID}/form-starts/slice-form/submit",
        json={"idempotency_key": "form-graph-1", "values": {"amount": 2500}},
    )
    assert submitted.status_code == 202, submitted.text
    form_execution = submitted.json()["execution_id"]
    assert form_execution in runtime.graph_plans and form_execution not in runtime.plans
    assert submitted.json()["release_id"] == released

    scope = plan_scope(backend)
    placement = backend.identity.repository.environments("acme")[0]
    fire_auth = LocalScheduleFireAuthorization(scope)
    assert isinstance(backend.schedule_fire(fire_auth, placement).starts, AsyncRoutedStartService)
    assert isinstance(backend.webhook_delivery(scope, placement).starts, AsyncRoutedStartService)

    scheduled = client.post(
        f"{BASE}/projects/{composition.PROJECT_ID}/schedules",
        json={
            "schedule_id": "slice-nightly",
            "workflow_id": composition.WORKFLOW_ID,
            "cron": "0 9 * * 1-5",
            "timezone": "America/New_York",
            "overlap_policy": "allow",
            "input": {"amount": 2500},
        },
    )
    assert scheduled.status_code == 201, scheduled.text
    assert backend.schedules is not None
    # Cursor starts at create time; rewind so Friday 13 Nov 2026 09:00 ET is due.
    backend.schedules.advance_cursor(
        scope, "slice-nightly", datetime(2026, 11, 13, 0, 0, tzinfo=UTC)
    )
    fire = AsyncScheduleService(
        backend.schedules,
        fire_auth,
        backend.start_service(fire_auth, placement),
        backend.starts,
        FixedClock(datetime(2026, 11, 15, 14, 0, tzinfo=UTC)),
        graph_starts=backend.graph_starts,
    )
    assert asyncio.run(fire.fire_due(scope)) == 1
    assert len(runtime.graph_plans) == 3
    assert len(runtime.plans) == 0


def test_ingress_starts_stay_proof_when_graph_runtime_is_absent(api, tmp_path):  # noqa: F811
    original, backend, data, runtime = api
    repository, scope, grant, _, _ = data
    grant_fixture_administrator(repository, grant)
    webhooks = SQLiteWebhookRepository(tmp_path / "webhooks.db")
    form_starts = SQLiteFormStartRepository(tmp_path / "form-starts.db")
    schedules = SQLiteScheduleRepository(tmp_path / "schedules.db")
    composed = replace(backend, webhooks=webhooks, form_starts=form_starts, schedules=schedules)
    with TestClient(create_app(composed), raise_server_exceptions=False) as client:
        client.headers.update(original.headers)
        assert publish_activate(client)
        placement = composed.identity.repository.environments("acme")[0]
        fire_auth = LocalScheduleFireAuthorization(scope)
        assert isinstance(composed.schedule_fire(fire_auth, placement).starts, AsyncStartService)
        assert isinstance(composed.webhook_delivery(scope, placement).starts, AsyncStartService)
        created = client.post(
            BASE + "/projects/hr/webhooks",
            json={
                "webhook_id": "proof-hook",
                "workflow_id": "onboarding",
                "secret": "s3cret",
            },
        )
        assert created.status_code == 201, created.text
        delivered = client.post(
            BASE + "/webhooks/proof-hook/deliver",
            headers={
                "X-Nexusflow-Webhook-Secret": "s3cret",
                "X-Nexusflow-Timestamp": _webhook_stamp(),
                "X-Nexusflow-Delivery-Id": "delivery-proof-1",
            },
            json={"input": {}},
        )
        assert delivered.status_code == 202, delivered.text
        assert delivered.json()["execution_id"] in runtime.plans
    webhooks.close()
    form_starts.close()
    schedules.close()
