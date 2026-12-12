"""Frozen secure package-transfer contracts (ADR 0082 / F09-T01b / T05b).

Protocol and types only. No HTTP routes, persistence, or live automation.
Transfer replaces the manual download→upload hop; it never activates.
"""

from __future__ import annotations

from typing import Annotated, Literal, Protocol, runtime_checkable

from pydantic import Field, field_validator, model_validator

from nexusflow.contracts.models import Contract, Digest, Identifier, Scope

SOURCE_PERMISSION = "package.export"
TARGET_PERMISSION = "package.import"
TransferState = Literal["staged"]


class SecurePackageTransferRequest(Contract):
    """Caller identity for an authenticated source→target package handoff."""

    operation_id: Identifier
    project_id: Identifier
    release_id: Identifier
    package_digest: Digest
    source_revision: Annotated[int, Field(ge=1, lt=2**63)]
    target_operation_id: Identifier


class SecurePackageTransferHttpRequest(SecurePackageTransferRequest):
    """Signed HTTP body: transfer request plus target environment."""

    target_environment_id: Identifier


class SecurePackageTransferReceipt(Contract):
    """Committed transfer outcome; always staged, never an activation."""

    operation_id: Identifier
    source_organization_id: Identifier
    source_environment_id: Identifier
    target_organization_id: Identifier
    target_environment_id: Identifier
    project_id: Identifier
    release_id: Identifier
    package_digest: Digest
    source_revision: Annotated[int, Field(ge=1, lt=2**63)]
    target_operation_id: Identifier
    target_import_revision: Annotated[int, Field(ge=1, lt=2**63)]
    actor_id: str
    created_at: str
    state: TransferState = "staged"

    @field_validator("state")
    @classmethod
    def only_staged(cls, value: str) -> str:
        if value != "staged":
            raise ValueError("secure transfer receipts must remain staged")
        return value

    @model_validator(mode="after")
    def scopes_match_policy(self) -> SecurePackageTransferReceipt:
        assert_transfer_scopes(
            Scope(
                organization_id=self.source_organization_id,
                environment_id=self.source_environment_id,
            ),
            Scope(
                organization_id=self.target_organization_id,
                environment_id=self.target_environment_id,
            ),
        )
        return self


@runtime_checkable
class SecurePackageTransferPort(Protocol):
    def transfer(
        self,
        source: Scope,
        target: Scope,
        request: SecurePackageTransferRequest,
        actor_id: str,
    ) -> SecurePackageTransferReceipt: ...


def assert_transfer_scopes(source: Scope, target: Scope) -> None:
    """Same-organization, distinct-environment policy (C04 + ADR 0082)."""

    if source.organization_id != target.organization_id:
        raise ValueError("secure transfer requires the same organization")
    if source.environment_id == target.environment_id:
        raise ValueError("secure transfer requires distinct environments")


def assert_transfer_receipt_non_activating(
    receipt: SecurePackageTransferReceipt | dict[str, object],
) -> None:
    """Reject any receipt shape that claims materialize/activate side effects."""

    if isinstance(receipt, SecurePackageTransferReceipt):
        payload = receipt.model_dump(mode="json")
    else:
        payload = receipt
    state = payload.get("state")
    if state != "staged":
        raise ValueError("secure transfer must not activate or materialize")
    forbidden = (
        "activation_revision",
        "active_release_id",
        "materialization_operation_id",
        "binding_revision_id",
        "configuration_revision",
    )
    for key in forbidden:
        if key in payload and payload[key] not in (None, "", 0):
            raise ValueError("secure transfer must not embed activation side effects")


def required_transfer_permissions() -> tuple[str, str]:
    """Document dual-scope authorization: export on source, import on target."""

    return (SOURCE_PERMISSION, TARGET_PERMISSION)
