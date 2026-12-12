"""Signed HTTP optional binding_revision_id on activation receipts."""

from dataclasses import replace

import pytest
from fastapi.testclient import TestClient

from nexusflow.apps.api import create_app
from nexusflow.modules.package_promotion.bindings import SQLiteBindingRepository
from nexusflow.tests.api.test_api import BASE, api, content, identity  # noqa: F401


@pytest.fixture
def configured(api, tmp_path):  # noqa: F811
    original, backend, data, runtime = api
    bindings = SQLiteBindingRepository(tmp_path / "bindings.db")
    backend = replace(backend, bindings=bindings)
    with TestClient(create_app(backend), raise_server_exceptions=False) as client:
        client.headers.update(original.headers)
        yield client, backend, data, runtime, bindings
    bindings.close()


def set_role(data, role: str, expected: int) -> None:
    repository, _, grant, _, _ = data
    repository.save_grant(replace(grant, role=role, revision=expected), expected_revision=expected)


def publish(client):
    assert (
        client.post(
            BASE + "/projects", json={"project_id": "hr", "name": "HR", "content": content()}
        ).status_code
        == 201
    )
    released = client.post(
        BASE + "/projects/hr/releases", json={"source_revision": 1, "idempotency_key": "rel-a"}
    )
    assert released.status_code == 201, released.text
    return released.json()["release_id"]


def test_activation_without_pin_keeps_legacy_receipt_shape(configured):
    client, _, _, _, _ = configured
    release_id = publish(client)
    activation = client.post(
        BASE + "/projects/hr/activation",
        json={
            "project_id": "hr",
            "release_id": release_id,
            "configuration_revision": "cfg-1",
            "operation_id": "activate-legacy",
            "expected_revision": 0,
        },
    )
    assert activation.status_code == 200, activation.text
    body = activation.json()
    assert "binding_revision_id" not in body
    assert body["configuration_revision"] == "cfg-1"


def test_activation_with_pin_surfaces_on_receipt_and_history(configured):
    client, _, data, _, _ = configured
    release_id = publish(client)
    set_role(data, "organization_administrator", 1)
    created = client.put(BASE + "/projects/hr/bindings/bind-1", json={"connections": []})
    assert created.status_code == 201, created.text
    set_role(data, "business_author", 2)
    activation = client.post(
        BASE + "/projects/hr/activation",
        json={
            "project_id": "hr",
            "release_id": release_id,
            "configuration_revision": "cfg-1",
            "binding_revision_id": "bind-1",
            "operation_id": "activate-bound",
            "expected_revision": 0,
        },
    )
    assert activation.status_code == 200, activation.text
    assert activation.json()["binding_revision_id"] == "bind-1"
    current = client.get(BASE + "/projects/hr/activation")
    assert current.status_code == 200 and current.json()["binding_revision_id"] == "bind-1"
    history = client.get(BASE + "/projects/hr/activations")
    assert history.status_code == 200, history.text
    assert history.json()["items"][0]["binding_revision_id"] == "bind-1"
    detail = client.get(BASE + "/projects/hr/activations/activate-bound")
    assert detail.status_code == 200 and detail.json()["binding_revision_id"] == "bind-1"


def test_missing_binding_pin_is_rejected_without_pointer_write(configured):
    client, backend, data, _, _ = configured
    release_id = publish(client)
    rejected = client.post(
        BASE + "/projects/hr/activation",
        json={
            "project_id": "hr",
            "release_id": release_id,
            "configuration_revision": "cfg-1",
            "binding_revision_id": "missing",
            "operation_id": "activate-missing",
            "expected_revision": 0,
        },
    )
    assert rejected.status_code == 422, rejected.text
    assert rejected.json()["code"] == "invalid_input"
    assert backend.activations.current(data[1], "hr") is None


def test_start_surfaces_pinned_binding_on_execution_accepted(configured):
    client, _, data, runtime, _ = configured
    release_id = publish(client)
    set_role(data, "organization_administrator", 1)
    assert (
        client.put(BASE + "/projects/hr/bindings/bind-1", json={"connections": []}).status_code
        == 201
    )
    set_role(data, "business_author", 2)
    activation = client.post(
        BASE + "/projects/hr/activation",
        json={
            "project_id": "hr",
            "release_id": release_id,
            "configuration_revision": "cfg-1",
            "binding_revision_id": "bind-1",
            "operation_id": "activate-start-pin",
            "expected_revision": 0,
        },
    )
    assert activation.status_code == 200, activation.text
    started = client.post(
        BASE + "/projects/hr/executions",
        json={"workflow_id": "onboarding", "idempotency_key": "run-bound", "input": {}},
    )
    assert started.status_code == 202, started.text
    body = started.json()
    assert body["binding_revision_id"] == "bind-1"
    assert body["configuration_revision"] == "cfg-1"
    plan = next(iter(runtime.plans.values()))
    assert plan.binding.binding_revision_id == "bind-1"
    retried = client.post(
        BASE + "/projects/hr/executions",
        json={"workflow_id": "onboarding", "idempotency_key": "run-bound", "input": {}},
    )
    assert retried.status_code == 202 and retried.json() == body


def test_start_without_pin_omits_binding_revision_id(configured):
    client, _, _, runtime, _ = configured
    release_id = publish(client)
    assert (
        client.post(
            BASE + "/projects/hr/activation",
            json={
                "project_id": "hr",
                "release_id": release_id,
                "configuration_revision": "cfg-1",
                "operation_id": "activate-no-pin-start",
                "expected_revision": 0,
            },
        ).status_code
        == 200
    )
    started = client.post(
        BASE + "/projects/hr/executions",
        json={"workflow_id": "onboarding", "idempotency_key": "run-no-pin", "input": {}},
    )
    assert started.status_code == 202, started.text
    assert "binding_revision_id" not in started.json()
    plan = next(iter(runtime.plans.values()))
    assert plan.binding.binding_revision_id is None
