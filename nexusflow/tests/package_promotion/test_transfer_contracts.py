"""Contract freeze for secure package transfer (ADR 0082)."""

from __future__ import annotations

import pytest
from pydantic import ValidationError

from nexusflow.contracts.models import Scope
from nexusflow.modules.package_promotion.transfer_types import (
    SOURCE_PERMISSION,
    TARGET_PERMISSION,
    SecurePackageTransferPort,
    SecurePackageTransferReceipt,
    SecurePackageTransferRequest,
    assert_transfer_receipt_non_activating,
    assert_transfer_scopes,
    required_transfer_permissions,
)

DIGEST = "sha256:" + ("b" * 64)
TIMESTAMP = "2026-12-12T04:00:00Z"
SOURCE = Scope(organization_id="acme", environment_id="dev")
TARGET = Scope(organization_id="acme", environment_id="uat")


def valid_request(**overrides: object) -> SecurePackageTransferRequest:
    payload = {
        "operation_id": "xfer-dev-uat-1",
        "project_id": "welcome",
        "release_id": "rel-dev-9",
        "package_digest": DIGEST,
        "source_revision": 9,
        "target_operation_id": "uat-stage-from-xfer-1",
    }
    payload.update(overrides)
    return SecurePackageTransferRequest.model_validate(payload)


def valid_receipt(**overrides: object) -> SecurePackageTransferReceipt:
    payload = {
        "operation_id": "xfer-dev-uat-1",
        "source_organization_id": "acme",
        "source_environment_id": "dev",
        "target_organization_id": "acme",
        "target_environment_id": "uat",
        "project_id": "welcome",
        "release_id": "rel-dev-9",
        "package_digest": DIGEST,
        "source_revision": 9,
        "target_operation_id": "uat-stage-from-xfer-1",
        "target_import_revision": 3,
        "actor_id": "promoter",
        "created_at": TIMESTAMP,
        "state": "staged",
    }
    payload.update(overrides)
    return SecurePackageTransferReceipt.model_validate(payload)


def test_request_and_receipt_accept_staged_handoff() -> None:
    request = valid_request()
    receipt = valid_receipt()
    assert request.package_digest == DIGEST
    assert receipt.state == "staged"
    assert receipt.target_operation_id == request.target_operation_id
    assert_transfer_receipt_non_activating(receipt)


def test_scopes_require_same_org_and_distinct_environments() -> None:
    assert_transfer_scopes(SOURCE, TARGET)
    with pytest.raises(ValueError, match="same organization"):
        assert_transfer_scopes(SOURCE, Scope(organization_id="other", environment_id="uat"))
    with pytest.raises(ValueError, match="distinct environments"):
        assert_transfer_scopes(SOURCE, SOURCE)
    with pytest.raises(ValidationError):
        valid_receipt(target_organization_id="other")
    with pytest.raises(ValidationError):
        valid_receipt(target_environment_id="dev")


def test_receipt_rejects_activating_shapes() -> None:
    with pytest.raises(ValidationError):
        valid_receipt(state="activated")
    hostile = valid_receipt().model_dump(mode="json")
    hostile["activation_revision"] = 12
    with pytest.raises(ValueError, match="activation side effects"):
        assert_transfer_receipt_non_activating(hostile)
    hostile = valid_receipt().model_dump(mode="json")
    hostile["state"] = "materialized"
    with pytest.raises(ValueError, match="must not activate or materialize"):
        assert_transfer_receipt_non_activating(hostile)


def test_required_permissions_document_dual_scope_authz() -> None:
    assert required_transfer_permissions() == (
        SOURCE_PERMISSION,
        TARGET_PERMISSION,
    )
    assert SOURCE_PERMISSION == "package.export"
    assert TARGET_PERMISSION == "package.import"


def test_secure_transfer_port_is_runtime_checkable() -> None:
    class FixtureTransfer:
        def transfer(self, source, target, request, actor_id):
            assert_transfer_scopes(source, target)
            return valid_receipt(
                operation_id=request.operation_id,
                source_organization_id=source.organization_id,
                source_environment_id=source.environment_id,
                target_organization_id=target.organization_id,
                target_environment_id=target.environment_id,
                project_id=request.project_id,
                release_id=request.release_id,
                package_digest=request.package_digest,
                source_revision=request.source_revision,
                target_operation_id=request.target_operation_id,
                actor_id=actor_id,
            )

    port: SecurePackageTransferPort = FixtureTransfer()
    assert isinstance(port, SecurePackageTransferPort)
    receipt = port.transfer(SOURCE, TARGET, valid_request(), "promoter")
    assert receipt.state == "staged"
    assert receipt.actor_id == "promoter"
    assert_transfer_receipt_non_activating(receipt)
