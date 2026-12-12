"""Domain acceptance for local/fake-port secure package transfer (ADR 0082)."""

from __future__ import annotations

from dataclasses import dataclass

import pytest

from nexusflow.contracts.models import Scope
from nexusflow.modules.package_promotion.package_format import decode_package, encode_package
from nexusflow.modules.package_promotion.package_imports import SQLitePackageImportRepository
from nexusflow.modules.package_promotion.transfer_types import (
    SecurePackageTransferPort,
    SecurePackageTransferRequest,
)
from nexusflow.modules.package_promotion.transfers import (
    SecurePackageTransferService,
    SQLiteTransferRepository,
)
from nexusflow.modules.package_promotion.types import ActivationError
from nexusflow.tests.package_promotion.test_package_format import release_with_activity

SOURCE = Scope(organization_id="acme", environment_id="dev")
TARGET = Scope(organization_id="acme", environment_id="uat")


class Authorization:
    actor = "transfer-actor"
    denied_permission: str | None = None
    calls: list

    def __init__(self) -> None:
        self.calls = []

    def authorize(self, scope, permission, resource):
        self.calls.append((scope, permission, resource))
        if self.denied_permission == permission:
            raise ActivationError("forbidden", "Denied")
        return self.actor


@dataclass(frozen=True)
class FakeExporter:
    package: object

    def export(self, scope, project_id, release_id):
        assert scope == SOURCE
        assert project_id == self.package.manifest.project_id
        assert release_id == self.package.manifest.release_id
        return self.package


@pytest.fixture
def package():
    release, activities = release_with_activity()
    return encode_package(release, activities)


@pytest.fixture
def system(tmp_path, package):
    imports = SQLitePackageImportRepository(str(tmp_path / "imports.db"))
    receipts = SQLiteTransferRepository(str(tmp_path / "transfers.db"))
    authorization = Authorization()
    service = SecurePackageTransferService(FakeExporter(package), imports, receipts, authorization)
    return service, imports, receipts, authorization, package


def request_for(package, **overrides):
    payload = {
        "operation_id": "xfer-1",
        "project_id": package.manifest.project_id,
        "release_id": package.manifest.release_id,
        "package_digest": package.manifest.package_digest,
        "source_revision": package.manifest.source_revision,
        "target_operation_id": "uat-stage-1",
    }
    payload.update(overrides)
    return SecurePackageTransferRequest.model_validate(payload)


def test_transfer_stages_target_without_activation(system):
    service, imports, _, authorization, package = system
    receipt = service.transfer(SOURCE, TARGET, request_for(package))
    assert isinstance(service, SecurePackageTransferPort)
    assert receipt.state == "staged"
    assert receipt.target_environment_id == "uat"
    assert receipt.package_digest == package.manifest.package_digest
    staged = imports.get(TARGET, "uat-stage-1")
    assert staged.state == "staged"
    assert staged.package_digest == package.manifest.package_digest
    downloaded = imports.download(TARGET, "uat-stage-1")
    assert (
        decode_package(downloaded.archive).manifest.package_digest
        == package.manifest.package_digest
    )
    assert [call[1] for call in authorization.calls] == [
        "package.export",
        "package.import",
    ]


def test_exact_retry_preserves_receipt_and_rejects_changed_identity(system):
    service, imports, receipts, _, package = system
    first = service.transfer(SOURCE, TARGET, request_for(package))
    second = service.transfer(SOURCE, TARGET, request_for(package))
    assert second == first
    assert receipts.get("acme", "xfer-1") == first
    with pytest.raises(ActivationError) as error:
        service.transfer(
            SOURCE,
            TARGET,
            request_for(package, target_operation_id="other-stage"),
        )
    assert error.value.code == "conflict"
    assert imports.list(TARGET).items[0].operation_id == "uat-stage-1"


def test_rejects_cross_org_same_env_and_missing_permissions(system):
    service, _, _, authorization, package = system
    with pytest.raises(ActivationError) as error:
        service.transfer(
            SOURCE,
            Scope(organization_id="other", environment_id="uat"),
            request_for(package),
        )
    assert error.value.code == "invalid_request"
    with pytest.raises(ActivationError) as error:
        service.transfer(SOURCE, SOURCE, request_for(package))
    assert error.value.code == "invalid_request"
    authorization.denied_permission = "package.import"
    with pytest.raises(ActivationError) as error:
        service.transfer(SOURCE, TARGET, request_for(package))
    assert error.value.code == "forbidden"


def test_digest_mismatch_refuses_before_staging(system, package):
    service, imports, _, _, _ = system
    with pytest.raises(ActivationError) as error:
        service.transfer(
            SOURCE,
            TARGET,
            request_for(
                package,
                package_digest="sha256:" + ("c" * 64),
            ),
        )
    assert error.value.code == "invalid_request"
    assert imports.list(TARGET).items == ()


def test_get_receipt_requires_source_export_and_survives_reopen(system, tmp_path, package):
    service, imports, receipts, authorization, _ = system
    created = service.transfer(SOURCE, TARGET, request_for(package))
    assert service.get(SOURCE, "xfer-1") == created
    authorization.calls.clear()
    authorization.denied_permission = "package.export"
    with pytest.raises(ActivationError) as error:
        service.get(SOURCE, "xfer-1")
    assert error.value.code == "forbidden"
    imports.close()
    receipts.close()
    reopened_imports = SQLitePackageImportRepository(str(tmp_path / "imports.db"))
    reopened_receipts = SQLiteTransferRepository(str(tmp_path / "transfers.db"))
    reopened = SecurePackageTransferService(
        FakeExporter(package),
        reopened_imports,
        reopened_receipts,
        Authorization(),
    )
    assert reopened.get(SOURCE, "xfer-1") == created
    reopened_imports.close()
    reopened_receipts.close()
