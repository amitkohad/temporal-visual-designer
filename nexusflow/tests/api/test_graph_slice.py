"""Real ASGI/SQLite/signed-token requests for the composed `graph.v1` slice (NF-T015j).

The Temporal runtime is a fake port: these tests prove API composition (palette, authoring,
activation preflight, routed start, status and progress routes), not a real worker.
"""

import json
from dataclasses import replace

import pytest
from fastapi.testclient import TestClient

from nexusflow.apps.api import create_app
from nexusflow.apps.api_backend import ApiBackend
from nexusflow.apps.graph_readiness import RoutedActivationReadiness
from nexusflow.contracts.graph import HTTP_JSON_ACTIVITY_REF
from nexusflow.modules.connectors.mock_repository import SQLiteHTTPMockScenarios
from nexusflow.modules.durable_runtime.graph_progress import pending_progress
from nexusflow.modules.durable_runtime.graph_progress_reader import ProgressUnavailable
from nexusflow.modules.durable_runtime.graph_starts import SQLiteGraphStartRepository
from nexusflow.modules.package_promotion.readiness import ProofActivationReadiness
from nexusflow.modules.package_promotion.types import ActivationRequest
from nexusflow.tests.api.test_api import BASE, Runtime, api, create, publish_activate  # noqa: F401
from nexusflow.tests.graph_contracts import composition, loader
from nexusflow.tests.identity.test_service import identity  # noqa: F401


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
    runtime = GraphRuntime()
    composed = replace(
        backend,
        runtime=runtime,
        mock_fixtures=fixtures,
        mock_fixture_dev_scopes=(scope,),
        graph_starts=graph_starts,
        graph_capabilities=CAPABILITIES,
    )
    with TestClient(create_app(composed), raise_server_exceptions=False) as client:
        client.headers.update(original.headers)
        yield client, composed, data, runtime
    fixtures.close()
    graph_starts.close()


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
