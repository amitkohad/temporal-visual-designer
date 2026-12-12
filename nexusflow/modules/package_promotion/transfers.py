"""Local/fake-port secure package transfer (ADR 0082 / F09-T02b).

Replaces the manual download→upload hop only. Dual-scope authz, same-org /
distinct-env policy, staged target import, never auto-activates.
"""

from __future__ import annotations

import json
import sqlite3
from collections.abc import Callable
from datetime import UTC, datetime
from pathlib import Path
from threading import RLock
from typing import Protocol

from pydantic import TypeAdapter, ValidationError

from nexusflow.contracts.models import Identifier, Scope
from nexusflow.modules.package_promotion.package_format import PackageArchive
from nexusflow.modules.package_promotion.package_imports import PackageImportRepository
from nexusflow.modules.package_promotion.transfer_types import (
    SOURCE_PERMISSION,
    TARGET_PERMISSION,
    SecurePackageTransferReceipt,
    SecurePackageTransferRequest,
    assert_transfer_receipt_non_activating,
    assert_transfer_scopes,
)
from nexusflow.modules.package_promotion.types import ActivationError
from nexusflow.modules.project_versioning.types import ProjectAuthorization


class SourcePackageExporter(Protocol):
    def export(self, scope: Scope, project_id: str, release_id: str) -> PackageArchive: ...


class TransferReceiptRepository(Protocol):
    def put(
        self, organization_id: str, receipt: SecurePackageTransferReceipt
    ) -> SecurePackageTransferReceipt: ...

    def get(
        self, organization_id: str, operation_id: str
    ) -> SecurePackageTransferReceipt | None: ...


def _fingerprint(
    request: SecurePackageTransferRequest, source: Scope, target: Scope
) -> dict[str, object]:
    return {
        "operation_id": request.operation_id,
        "source_organization_id": source.organization_id,
        "source_environment_id": source.environment_id,
        "target_organization_id": target.organization_id,
        "target_environment_id": target.environment_id,
        "project_id": request.project_id,
        "release_id": request.release_id,
        "package_digest": request.package_digest,
        "source_revision": request.source_revision,
        "target_operation_id": request.target_operation_id,
    }


def _matches(
    receipt: SecurePackageTransferReceipt,
    request: SecurePackageTransferRequest,
    source: Scope,
    target: Scope,
) -> bool:
    expected = _fingerprint(request, source, target)
    actual = {key: getattr(receipt, key) for key in expected}
    return actual == expected


class SQLiteTransferRepository:
    """Organization-scoped immutable transfer receipts for exact retries."""

    def __init__(self, database: str | Path) -> None:
        self._lock = RLock()
        self._db = sqlite3.connect(database, check_same_thread=False)
        self._db.row_factory = sqlite3.Row
        self._db.execute(
            """CREATE TABLE IF NOT EXISTS package_transfers (
            organization_id TEXT NOT NULL,
            operation_id TEXT NOT NULL,
            receipt_json TEXT NOT NULL,
            PRIMARY KEY (organization_id, operation_id))"""
        )
        self._db.commit()

    def close(self) -> None:
        with self._lock:
            self._db.close()

    def put(
        self, organization_id: str, receipt: SecurePackageTransferReceipt
    ) -> SecurePackageTransferReceipt:
        assert_transfer_receipt_non_activating(receipt)
        encoded = json.dumps(receipt.model_dump(mode="json"), separators=(",", ":"), sort_keys=True)
        with self._lock:
            self._db.execute("BEGIN IMMEDIATE")
            try:
                existing = self._db.execute(
                    """SELECT receipt_json FROM package_transfers
                    WHERE organization_id=? AND operation_id=?""",
                    (organization_id, receipt.operation_id),
                ).fetchone()
                if existing is not None:
                    prior = SecurePackageTransferReceipt.model_validate_json(
                        existing["receipt_json"]
                    )
                    if prior.model_dump(mode="json") != receipt.model_dump(mode="json"):
                        raise ActivationError("conflict", "Transfer operation already exists")
                    self._db.commit()
                    return prior
                self._db.execute(
                    "INSERT INTO package_transfers VALUES (?,?,?)",
                    (organization_id, receipt.operation_id, encoded),
                )
                self._db.commit()
                return receipt
            except BaseException:
                self._db.rollback()
                raise

    def get(self, organization_id: str, operation_id: str) -> SecurePackageTransferReceipt | None:
        with self._lock:
            row = self._db.execute(
                """SELECT receipt_json FROM package_transfers
                WHERE organization_id=? AND operation_id=?""",
                (organization_id, operation_id),
            ).fetchone()
            if row is None:
                return None
            return SecurePackageTransferReceipt.model_validate_json(row["receipt_json"])


class SecurePackageTransferService:
    """Executable SecurePackageTransferPort against local export + import stores."""

    def __init__(
        self,
        exporter: SourcePackageExporter,
        imports: PackageImportRepository,
        receipts: TransferReceiptRepository,
        authorization: ProjectAuthorization,
    ) -> None:
        self.exporter = exporter
        self.imports = imports
        self.receipts = receipts
        self.authorization = authorization

    @staticmethod
    def _safe[T](operation: Callable[[], T]) -> T:
        try:
            return operation()
        except ActivationError:
            raise
        except (OSError, RuntimeError, sqlite3.Error, ValidationError, ValueError, TypeError):
            raise ActivationError("unavailable", "Transfer storage is unavailable") from None

    def get(self, source: Scope, operation_id: str) -> SecurePackageTransferReceipt:
        self.authorization.authorize(source, SOURCE_PERMISSION, "package-transfers")
        try:
            TypeAdapter(Identifier).validate_python(operation_id, strict=True)
        except ValidationError:
            raise ActivationError("invalid_request", "Invalid transfer identifier") from None
        receipt = self._safe(lambda: self.receipts.get(source.organization_id, operation_id))
        if receipt is None:
            raise ActivationError("not_found", "Transfer operation was not found")
        if (
            receipt.source_organization_id != source.organization_id
            or receipt.source_environment_id != source.environment_id
        ):
            raise ActivationError("not_found", "Transfer operation was not found")
        return receipt

    def transfer(
        self,
        source: Scope,
        target: Scope,
        request: SecurePackageTransferRequest,
    ) -> SecurePackageTransferReceipt:
        try:
            assert_transfer_scopes(source, target)
        except ValueError as error:
            raise ActivationError("invalid_request", str(error)) from None
        try:
            for identifier in (
                request.operation_id,
                request.project_id,
                request.release_id,
                request.target_operation_id,
            ):
                TypeAdapter(Identifier).validate_python(identifier, strict=True)
        except ValidationError:
            raise ActivationError("invalid_request", "Invalid transfer identifier") from None

        # Fresh dual-scope authorization (export on source, import on target).
        self.authorization.authorize(source, SOURCE_PERMISSION, request.project_id)
        actor = self.authorization.authorize(target, TARGET_PERMISSION, "package-imports")

        existing = self._safe(
            lambda: self.receipts.get(source.organization_id, request.operation_id)
        )
        if existing is not None:
            if not _matches(existing, request, source, target):
                raise ActivationError("conflict", "Transfer operation already exists")
            assert_transfer_receipt_non_activating(existing)
            return existing

        package = self._safe(
            lambda: self.exporter.export(source, request.project_id, request.release_id)
        )
        manifest = package.manifest
        if (
            manifest.project_id != request.project_id
            or manifest.release_id != request.release_id
            or manifest.package_digest != request.package_digest
            or manifest.source_revision != request.source_revision
            or manifest.organization_id != source.organization_id
        ):
            raise ActivationError(
                "invalid_request", "Exported package does not match transfer request"
            )

        staged = self._safe(
            lambda: self.imports.put(target, request.target_operation_id, package, actor)
        )
        if staged.package_digest != request.package_digest:
            raise ActivationError("conflict", "Target staged import conflicts")
        if staged.state != "staged":
            raise ActivationError("unavailable", "Transfer produced a non-staged import")

        receipt = SecurePackageTransferReceipt(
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
            target_import_revision=staged.revision,
            actor_id=actor,
            created_at=datetime.now(UTC).isoformat(),
            state="staged",
        )
        assert_transfer_receipt_non_activating(receipt)
        return self._safe(lambda: self.receipts.put(source.organization_id, receipt))
