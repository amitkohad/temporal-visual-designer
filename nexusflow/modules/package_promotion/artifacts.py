"""Local/fake ArtifactStorePort adapters (ADR 0080 / F09-T02b).

Content-addressed approved executable bytes by digest within a scope.
Never executes archive code. Catalog adapter keeps destination publication
as the executable-trust gate (C03).
"""

from __future__ import annotations

import hashlib
import re
import sqlite3
from threading import RLock

from pydantic import TypeAdapter, ValidationError

from nexusflow.contracts.models import Digest, Scope
from nexusflow.modules.activity_catalog.catalog_types import CatalogRepository
from nexusflow.modules.activity_catalog.types import CatalogError
from nexusflow.modules.package_promotion.binding_types import ArtifactBytes, ArtifactStorePort
from nexusflow.modules.package_promotion.types import ActivationError

_DIGEST = re.compile(r"^sha256:[a-f0-9]{64}$")
_MAX_BYTES = 6 * 1024 * 1024


def _require_digest(digest: str) -> str:
    try:
        return TypeAdapter(Digest).validate_python(digest, strict=True)
    except (ValidationError, TypeError, ValueError):
        raise ActivationError("invalid_request", "Artifact digest is invalid") from None


def _content_digest(content: bytes) -> str:
    return "sha256:" + hashlib.sha256(content).hexdigest()


class MemoryArtifactStore:
    """In-memory scoped CAS for local/fake conformance (put seeds test fixtures)."""

    def __init__(self, *, maximum_bytes: int = _MAX_BYTES) -> None:
        if maximum_bytes < 1 or maximum_bytes > _MAX_BYTES:
            raise ValueError("maximum_bytes out of range")
        self._lock = RLock()
        self._maximum_bytes = maximum_bytes
        self._items: dict[tuple[str, str, str], bytes] = {}

    def put(self, scope: Scope, digest: str, content: bytes) -> ArtifactBytes:
        selected = _require_digest(digest)
        if not isinstance(content, (bytes, bytearray)) or len(content) > self._maximum_bytes:
            raise ActivationError("invalid_request", "Artifact content is invalid")
        payload = bytes(content)
        if _content_digest(payload) != selected:
            raise ActivationError("invalid_request", "Artifact content digest mismatch")
        key = (scope.organization_id, scope.environment_id, selected)
        with self._lock:
            existing = self._items.get(key)
            if existing is not None and existing != payload:
                raise ActivationError("conflict", "Artifact digest already bound")
            self._items[key] = payload
        return ArtifactBytes(digest=selected, content=payload)

    def get(self, scope: Scope, digest: str) -> ArtifactBytes:
        selected = _require_digest(digest)
        key = (scope.organization_id, scope.environment_id, selected)
        with self._lock:
            content = self._items.get(key)
        if content is None:
            raise ActivationError("not_found", "Artifact was not found")
        if _content_digest(content) != selected:
            raise ActivationError("unavailable", "Artifact storage integrity failed")
        return ArtifactBytes(digest=selected, content=content)


class CatalogArtifactStore:
    """ArtifactStorePort over a destination catalog (published/non-withdrawn only)."""

    def __init__(self, catalog: CatalogRepository) -> None:
        self.catalog = catalog

    def get(self, scope: Scope, digest: str) -> ArtifactBytes:
        selected = _require_digest(digest)
        try:
            entry = self.catalog.by_digest(scope, selected)
            if entry is None or entry.state == "withdrawn":
                raise ActivationError("not_found", "Artifact was not found")
            exported = self.catalog.export(scope, entry.reference)
        except ActivationError:
            raise
        except CatalogError as error:
            if error.code in {"not_found", "withdrawn"}:
                raise ActivationError("not_found", "Artifact was not found") from None
            raise ActivationError("unavailable", "Artifact storage is unavailable") from None
        except (OSError, RuntimeError, sqlite3.Error, ValueError, TypeError):
            raise ActivationError("unavailable", "Artifact storage is unavailable") from None
        if (
            _content_digest(exported.archive) != selected
            or entry.reference.artifact_digest != selected
        ):
            raise ActivationError("unavailable", "Artifact storage integrity failed")
        return ArtifactBytes(digest=selected, content=exported.archive)


def assert_artifact_store(port: object) -> ArtifactStorePort:
    if not isinstance(port, ArtifactStorePort):
        raise TypeError("Object does not implement ArtifactStorePort")
    return port
