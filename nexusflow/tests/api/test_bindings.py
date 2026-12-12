"""Signed HTTP administration of immutable, metadata-only BindingRevisions."""

from dataclasses import replace

import pytest
from fastapi.testclient import TestClient

from nexusflow.apps.api import create_app
from nexusflow.modules.package_promotion.bindings import SQLiteBindingRepository
from nexusflow.tests.api.test_api import BASE, api, identity  # noqa: F401

PATH = BASE + "/projects/hr/bindings"


def payload(
    *,
    name: str = "approvals-http",
    connection_id: str = "uat-approvals",
    secret_reference: str | None = "kv-bearer",
) -> dict:
    return {
        "connections": [
            {
                "declaration_name": name,
                "connector_kind": "http",
                "connection_id": connection_id,
                "connection_revision": "v1",
                "secret_reference": secret_reference,
            }
        ]
    }


@pytest.fixture
def configured(api, tmp_path):  # noqa: F811
    original, backend, data, runtime = api
    repository, _, grant, _, _ = data
    repository.save_grant(replace(grant, role="organization_administrator"), expected_revision=1)
    bindings = SQLiteBindingRepository(tmp_path / "bindings.db")
    backend = replace(backend, bindings=bindings)
    with TestClient(create_app(backend), raise_server_exceptions=False) as client:
        client.headers.update(original.headers)
        yield client, backend, data, runtime
    bindings.close()


def test_put_get_and_retry_expose_metadata_only_before_project_exists(configured):
    client, backend, data, _ = configured
    first = client.put(PATH + "/bind-1", json=payload())
    assert first.status_code == 201, first.text
    metadata = first.json()
    assert metadata["binding_revision"] == "bind-1"
    assert metadata["project_id"] == "hr" and metadata["revision"] == 1
    assert metadata["actor_id"] == "pairwise-subject"
    assert "connections" not in metadata
    assert "kv-bearer" not in first.text
    assert client.put(PATH + "/bind-1", json=payload()).json() == metadata
    assert client.get(PATH + "/bind-1").json() == metadata
    assert backend.projects.list_projects(data[1]) == ()
    different = client.put(PATH + "/bind-1", json=payload(secret_reference="other-ref"))
    assert different.status_code == 409
    assert "other-ref" not in different.text
    assert client.get(PATH + "/absent").status_code == 404


def test_binding_history_is_project_scoped_and_cursor_paginated(configured):
    client, _, _, _ = configured
    receipts = []
    for revision in range(1, 4):
        response = client.put(
            PATH + f"/bind-{revision}",
            json=payload(name=f"conn-{revision}", connection_id=f"c-{revision}"),
        )
        assert response.status_code == 201, response.text
        receipts.append(response.json())
    page = client.get(PATH + "?limit=2").json()
    assert page["items"] == [receipts[2], receipts[1]]
    next_page = client.get(PATH + f"?before_revision={page['next_before_revision']}").json()
    assert next_page["items"] == [receipts[0]]
    assert next_page["next_before_revision"] is None
    assert client.get(PATH.replace("/hr/", "/other/")).json()["items"] == []


def test_each_operation_reauthorizes_after_grant_revocation(configured):
    client, _, data, _ = configured
    assert client.put(PATH + "/bind-1", json=payload()).status_code == 201
    repository, scope, grant, _, _ = data
    repository.revoke_grant(scope, grant.grant_id, expected_revision=2)
    assert client.get(PATH).status_code == 403
    assert client.get(PATH + "/bind-1").status_code == 403
    assert client.put(PATH + "/bind-1", json=payload()).status_code == 403


def test_missing_provider_is_unavailable(api):  # noqa: F811
    original, backend, data, _ = api
    repository, _, grant, _, _ = data
    repository.save_grant(replace(grant, role="organization_administrator"), expected_revision=1)
    with TestClient(create_app(backend), raise_server_exceptions=False) as client:
        client.headers.update(original.headers)
        assert client.get(PATH).status_code == 503
