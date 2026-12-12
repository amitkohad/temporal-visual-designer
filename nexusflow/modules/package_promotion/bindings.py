"""Durable BindingRevision snapshots; secret references only (ADR 0080 / F09-T02b)."""

from __future__ import annotations

import json
import sqlite3
from collections.abc import Callable
from datetime import UTC, datetime
from pathlib import Path
from threading import RLock

from pydantic import TypeAdapter, ValidationError

from nexusflow.contracts.models import Identifier, Scope
from nexusflow.modules.package_promotion.binding_types import (
    BindingRepositoryPort,
    BindingRevisionMetadata,
    BindingRevisionPage,
    BindingRevisionRecord,
    BindingRevisionWrite,
    assert_no_secret_values,
)
from nexusflow.modules.package_promotion.types import ActivationError
from nexusflow.modules.project_versioning.canonical import canonical, digest
from nexusflow.modules.project_versioning.types import ProjectAuthorization


def _encode(write: BindingRevisionWrite) -> tuple[str, str]:
    assert_no_secret_values(write)
    payload = write.model_dump(mode="json")
    encoded = canonical(payload)
    if len(encoded.encode("utf-8")) > 32768:
        raise ValueError("BindingRevision exceeds byte limit")
    return encoded, digest(payload)


def _decode(encoded: str) -> tuple[BindingRevisionWrite, str]:
    if len(encoded.encode("utf-8")) > 32768:
        raise ValueError("BindingRevision exceeds byte limit")
    value = json.loads(encoded)
    if type(value) is not dict:
        raise ValueError("BindingRevision must be an object")
    # Strict Contract validation requires tuple connections.
    connections = value.get("connections")
    if isinstance(connections, list):
        value = {**value, "connections": tuple(connections)}
    write = BindingRevisionWrite.model_validate(value)
    normalized, checksum = _encode(write)
    if normalized != encoded:
        raise ValueError("BindingRevision encoding mismatch")
    return write, checksum


def _pagination(limit: int, before: int | None) -> None:
    if (
        type(limit) is not int
        or not 1 <= limit <= 100
        or (before is not None and (type(before) is not int or not 1 <= before < 2**63))
    ):
        raise ActivationError("invalid_request", "Invalid binding pagination")


class SQLiteBindingRepository:
    """Immutable scoped BindingRevision store implementing BindingRepositoryPort."""

    def __init__(self, database: str | Path, *, maximum_revisions_per_project: int = 1000):
        if type(maximum_revisions_per_project) is not int or maximum_revisions_per_project < 1:
            raise ValueError("Binding revision quota must be positive")
        self.maximum_revisions_per_project = maximum_revisions_per_project
        self._lock = RLock()
        self._db = sqlite3.connect(database, check_same_thread=False)
        self._db.row_factory = sqlite3.Row
        self._db.execute(
            """CREATE TABLE IF NOT EXISTS binding_revisions (
            organization_id TEXT NOT NULL, environment_id TEXT NOT NULL,
            project_id TEXT NOT NULL, binding_revision TEXT NOT NULL,
            revision INTEGER NOT NULL, bindings_json TEXT NOT NULL,
            bindings_digest TEXT NOT NULL, actor_id TEXT NOT NULL, created_at TEXT NOT NULL,
            PRIMARY KEY (organization_id, environment_id, project_id, binding_revision),
            UNIQUE (organization_id, environment_id, project_id, revision))"""
        )
        self._db.commit()

    def close(self) -> None:
        with self._lock:
            self._db.close()

    @staticmethod
    def _metadata(row: sqlite3.Row) -> BindingRevisionMetadata:
        return BindingRevisionMetadata.model_validate(
            {
                key: row[key]
                for key in (
                    "project_id",
                    "binding_revision",
                    "revision",
                    "bindings_digest",
                    "actor_id",
                    "created_at",
                )
            }
        )

    @staticmethod
    def _key(scope: Scope, project_id: str) -> tuple[str, str, str]:
        return scope.organization_id, scope.environment_id, project_id

    def _get(self, scope: Scope, project_id: str, binding_revision: str) -> BindingRevisionRecord:
        row = self._db.execute(
            """SELECT * FROM binding_revisions WHERE organization_id=?
            AND environment_id=? AND project_id=? AND binding_revision=?""",
            (*self._key(scope, project_id), binding_revision),
        ).fetchone()
        if row is None:
            raise ActivationError("not_found", "Binding revision was not found")
        metadata = self._metadata(row)
        write, checksum = _decode(row["bindings_json"])
        if checksum != metadata.bindings_digest:
            raise ValueError("BindingRevision integrity mismatch")
        return BindingRevisionRecord(metadata=metadata, write=write)

    @staticmethod
    def _safe[T](operation: Callable[[], T]) -> T:
        try:
            return operation()
        except (sqlite3.Error, ValueError, TypeError, RecursionError, OverflowError):
            raise OSError("Binding storage is unavailable") from None

    def get(self, scope: Scope, project_id: str, binding_revision: str) -> BindingRevisionRecord:
        with self._lock:
            return self._safe(lambda: self._get(scope, project_id, binding_revision))

    def put(
        self,
        scope: Scope,
        project_id: str,
        binding_revision: str,
        write: BindingRevisionWrite,
        actor_id: str,
    ) -> BindingRevisionMetadata:
        try:
            normalized, checksum = _encode(write)
        except (ValueError, TypeError, RecursionError, OverflowError, ValidationError):
            raise ActivationError("invalid_request", "Invalid binding revision") from None
        with self._lock:
            return self._safe(
                lambda: self._put(
                    scope, project_id, binding_revision, normalized, checksum, actor_id
                )
            )

    def _put(
        self,
        scope: Scope,
        project_id: str,
        binding_revision: str,
        normalized: str,
        checksum: str,
        actor_id: str,
    ) -> BindingRevisionMetadata:
        self._db.execute("BEGIN IMMEDIATE")
        try:
            try:
                existing = self._get(scope, project_id, binding_revision)
            except ActivationError as error:
                if error.code != "not_found":
                    raise
            else:
                existing_json, _ = _encode(existing.write)
                if existing_json != normalized:
                    raise ActivationError("conflict", "Binding revision is immutable")
                self._db.commit()
                return existing.metadata
            count, maximum = self._db.execute(
                """SELECT COUNT(*), COALESCE(MAX(revision), 0)
                FROM binding_revisions WHERE organization_id=? AND environment_id=?
                AND project_id=?""",
                self._key(scope, project_id),
            ).fetchone()
            if count >= self.maximum_revisions_per_project or maximum >= 2**63 - 1:
                raise ActivationError("conflict", "Binding revision quota exceeded")
            metadata = BindingRevisionMetadata(
                project_id=project_id,
                binding_revision=binding_revision,
                revision=maximum + 1,
                bindings_digest=checksum,
                actor_id=actor_id,
                created_at=datetime.now(UTC).isoformat(),
            )
            self._db.execute(
                "INSERT INTO binding_revisions VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    *self._key(scope, project_id),
                    binding_revision,
                    metadata.revision,
                    normalized,
                    checksum,
                    actor_id,
                    metadata.created_at,
                ),
            )
            self._db.commit()
            return metadata
        except BaseException:
            self._db.rollback()
            raise

    def list(
        self,
        scope: Scope,
        project_id: str,
        limit: int = 50,
        before_revision: int | None = None,
    ) -> BindingRevisionPage:
        _pagination(limit, before_revision)

        def read() -> BindingRevisionPage:
            rows = self._db.execute(
                """SELECT project_id, binding_revision, revision,
                bindings_digest, actor_id, created_at FROM binding_revisions
                WHERE organization_id=? AND environment_id=? AND project_id=? AND revision<=?
                ORDER BY revision DESC LIMIT ?""",
                (
                    *self._key(scope, project_id),
                    before_revision - 1 if before_revision is not None else 2**63 - 1,
                    limit + 1,
                ),
            ).fetchall()
            items = tuple(self._metadata(row) for row in rows[:limit])
            return BindingRevisionPage(
                items=items,
                next_before_revision=items[-1].revision if len(rows) > limit else None,
            )

        with self._lock:
            return self._safe(read)


class BindingService:
    def __init__(
        self, repository: BindingRepositoryPort, authorization: ProjectAuthorization
    ) -> None:
        self.repository = repository
        self.authorization = authorization

    def _authorize(self, scope: Scope, project_id: str, revision: str | None = None) -> str:
        actor = self.authorization.authorize(scope, "connection.manage", "bindings")
        try:
            for identifier in (project_id, revision):
                if identifier is not None:
                    TypeAdapter(Identifier).validate_python(identifier, strict=True)
        except ValidationError:
            raise ActivationError("invalid_request", "Invalid binding identifier") from None
        return actor

    @staticmethod
    def _safe[T](operation: Callable[[], T]) -> T:
        try:
            return operation()
        except (OSError, RuntimeError, sqlite3.Error, ValueError, TypeError, RecursionError):
            raise ActivationError("unavailable", "Binding storage is unavailable") from None

    def put(
        self,
        scope: Scope,
        project_id: str,
        revision: str,
        request: BindingRevisionWrite,
    ) -> BindingRevisionMetadata:
        actor = self._authorize(scope, project_id, revision)
        try:
            assert_no_secret_values(request)
        except ValueError as error:
            raise ActivationError("invalid_request", str(error)) from None
        return self._safe(lambda: self.repository.put(scope, project_id, revision, request, actor))

    def get(self, scope: Scope, project_id: str, revision: str) -> BindingRevisionMetadata:
        self._authorize(scope, project_id, revision)
        return self._safe(lambda: self.repository.get(scope, project_id, revision).metadata)

    def list(
        self, scope: Scope, project_id: str, *, limit: int = 50, before_revision: int | None = None
    ) -> BindingRevisionPage:
        self._authorize(scope, project_id)
        _pagination(limit, before_revision)
        return self._safe(lambda: self.repository.list(scope, project_id, limit, before_revision))
