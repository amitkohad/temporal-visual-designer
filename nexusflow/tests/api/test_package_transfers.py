"""Signed HTTP secure package transfer: stages target without activating."""

from dataclasses import replace

import pytest
from fastapi.testclient import TestClient

from nexusflow.apps.api import create_app
from nexusflow.contracts.models import Scope
from nexusflow.modules.package_promotion.package_format import decode_package
from nexusflow.modules.package_promotion.package_imports import SQLitePackageImportRepository
from nexusflow.modules.package_promotion.transfers import SQLiteTransferRepository
from nexusflow.tests.api.test_api import BASE, api, identity  # noqa: F401
from nexusflow.tests.api.test_project_packages import download, publish

UAT = BASE.replace("/dev", "/uat")
PROD = BASE.replace("/dev", "/prod")


@pytest.fixture
def transfers(api, tmp_path):  # noqa: F811
    original, backend, data, runtime = api
    repository, _, grant, _, _ = data
    repository.save_grant(
        replace(grant, scope=Scope(organization_id="acme", environment_id="uat")),
        expected_revision=0,
    )
    imports = SQLitePackageImportRepository(str(tmp_path / "imports.db"))
    receipts = SQLiteTransferRepository(str(tmp_path / "transfers.db"))
    configured = replace(backend, package_imports=imports, package_transfers=receipts)
    with TestClient(create_app(configured), raise_server_exceptions=False) as client:
        client.headers.update(original.headers)
        yield client, configured, data, runtime, imports, receipts
    imports.close()
    receipts.close()


def transfer_body(archive, **overrides):
    manifest = decode_package(archive).manifest
    payload = {
        "operation_id": "xfer-dev-uat-1",
        "project_id": manifest.project_id,
        "release_id": manifest.release_id,
        "package_digest": manifest.package_digest,
        "source_revision": manifest.source_revision,
        "target_operation_id": "uat-from-xfer-1",
        "target_environment_id": "uat",
    }
    payload.update(overrides)
    return payload


def test_transfer_stages_uat_without_activation_and_retries(transfers):
    client, backend, data, runtime, imports, _ = transfers
    archive = download(client, publish(client)).content
    first = client.post(BASE + "/package-transfers", json=transfer_body(archive))
    assert first.status_code == 201, first.text
    receipt = first.json()
    assert receipt["state"] == "staged"
    assert receipt["target_environment_id"] == "uat"
    assert receipt["target_operation_id"] == "uat-from-xfer-1"
    assert "activation_revision" not in receipt
    assert client.post(BASE + "/package-transfers", json=transfer_body(archive)).json() == receipt
    assert client.get(BASE + "/package-transfers/xfer-dev-uat-1").json() == receipt
    staged = client.get(UAT + "/package-imports/uat-from-xfer-1")
    assert staged.status_code == 200, staged.text
    assert staged.json()["state"] == "staged"
    assert staged.json()["package_digest"] == receipt["package_digest"]
    downloaded = client.get(UAT + "/package-imports/uat-from-xfer-1/archive")
    assert downloaded.status_code == 200
    assert downloaded.content == archive
    uat = Scope(organization_id="acme", environment_id="uat")
    assert backend.projects.list_projects(uat) == ()
    assert backend.activations.current(uat, "hr") is None
    assert not runtime.plans
    assert imports.get(uat, "uat-from-xfer-1").state == "staged"


def test_transfer_conflict_authz_and_missing_provider(transfers):
    client, backend, data, _, _, _ = transfers
    archive = download(client, publish(client)).content
    body = transfer_body(archive)
    assert client.post(BASE + "/package-transfers", json=body).status_code == 201
    conflict = client.post(
        BASE + "/package-transfers",
        json={**body, "target_operation_id": "other-stage"},
    )
    assert conflict.status_code == 409
    same_env = client.post(
        BASE + "/package-transfers",
        json={**body, "operation_id": "xfer-2", "target_environment_id": "dev"},
    )
    assert same_env.status_code == 422

    repository, scope, grant, _, _ = data
    repository.revoke_grant(scope, grant.grant_id, expected_revision=1)
    assert client.post(BASE + "/package-transfers", json=body).status_code == 403

    bare = replace(backend, package_transfers=None)
    with TestClient(create_app(bare), raise_server_exceptions=False) as missing:
        missing.headers.update(client.headers)
        # Dev grant revoked above — restore for the missing-provider probe.
        repository.save_grant(grant, expected_revision=2)
        assert missing.post(BASE + "/package-transfers", json=body).status_code == 503


def test_prod_transfer_requires_production_support(transfers):
    client, _, data, _, _, _ = transfers
    archive = download(client, publish(client)).content
    repository, _, grant, _, _ = data
    prod = Scope(organization_id="acme", environment_id="prod")
    body = transfer_body(
        archive,
        operation_id="xfer-dev-prod-1",
        target_operation_id="prod-from-xfer-1",
        target_environment_id="prod",
    )
    # business_author alone cannot import to Prod.
    assert client.post(BASE + "/package-transfers", json=body).status_code == 403
    repository.save_grant(
        replace(grant, scope=prod, role="production_support"), expected_revision=0
    )
    result = client.post(BASE + "/package-transfers", json=body)
    assert result.status_code == 201, result.text
    assert result.json()["state"] == "staged"
    assert result.json()["target_environment_id"] == "prod"
    assert client.get(PROD + "/package-imports/prod-from-xfer-1").json()["state"] == "staged"
