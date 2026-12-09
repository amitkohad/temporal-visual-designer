"""Bounded immutable host-provided blob mock fixtures; no execution or persistence."""

import base64
import hashlib
import re
from typing import Any

from pydantic import TypeAdapter

from nexusflow.contracts.models import Identifier, Scope
from nexusflow.modules.connectors.blob_mock_types import BlobMockError, BlobMockScenario
from nexusflow.modules.connectors.blob_types import (
    HARD_MAX_BYTES,
    OBJECT_KEY_PATTERN,
    normalize_object_key,
)
from nexusflow.modules.project_versioning.canonical import digest


def _scope(value: Scope) -> Scope:
    if type(value) is not Scope:
        raise ValueError
    return Scope.model_validate(
        {"organization_id": value.organization_id, "environment_id": value.environment_id},
        strict=True,
    )


def _identifier(value: str) -> str:
    if type(value) is not str:
        raise ValueError
    return TypeAdapter(Identifier).validate_python(value, strict=True)


def checked_blob_scenario(
    value: BlobMockScenario,
    *,
    max_bytes: int = 1_048_576,
) -> BlobMockScenario:
    """Validate strict private fields and return an independent immutable snapshot."""
    try:
        if type(max_bytes) is not int or not 1 <= max_bytes <= HARD_MAX_BYTES:
            raise ValueError
        if type(value) is not BlobMockScenario:
            raise ValueError
        scope = _scope(value.scope)
        connection_id = _identifier(value.connection_id)
        revision = _identifier(value.connection_revision)
        if value.operation not in {"get", "put"}:
            raise ValueError
        key = normalize_object_key(value.expected_object_key)
        if re.fullmatch(OBJECT_KEY_PATTERN, key) is None:
            raise ValueError
        if value.status not in {"found", "not_found", "rejected", "written", "conflict"}:
            raise ValueError
        if value.operation == "get" and value.status not in {"found", "not_found", "rejected"}:
            raise ValueError
        if value.operation == "put" and value.status not in {"written", "conflict", "rejected"}:
            raise ValueError
        if type(value.body) is not bytes or len(value.body) > max_bytes:
            raise ValueError
        content_digest = value.content_digest
        content_bytes = value.content_bytes
        content_type = value.content_type
        if value.status in {"found", "written"}:
            if type(value.body) is not bytes:
                raise ValueError
            computed = "sha256:" + hashlib.sha256(value.body).hexdigest()
            if content_digest is None:
                content_digest = computed
            elif type(content_digest) is not str or content_digest != computed:
                raise ValueError
            if content_bytes is None:
                content_bytes = len(value.body)
            elif type(content_bytes) is not int or content_bytes != len(value.body):
                raise ValueError
        else:
            if value.body:
                raise ValueError
            content_digest = None
            content_bytes = None
        if content_type is not None:
            if type(content_type) is not str or not 1 <= len(content_type) <= 128:
                raise ValueError
            if any(ord(char) < 32 or ord(char) == 127 for char in content_type):
                raise ValueError
        expected_content_digest = value.expected_content_digest
        expected_content_bytes = value.expected_content_bytes
        if value.operation == "put":
            if expected_content_digest is not None and type(expected_content_digest) is not str:
                raise ValueError
            if expected_content_bytes is not None and (
                type(expected_content_bytes) is not int
                or not 0 <= expected_content_bytes <= max_bytes
            ):
                raise ValueError
        elif expected_content_digest is not None or expected_content_bytes is not None:
            raise ValueError
        return BlobMockScenario(
            scope=scope,
            connection_id=connection_id,
            connection_revision=revision,
            operation=value.operation,
            expected_object_key=key,
            status=value.status,
            content_digest=content_digest,
            content_bytes=content_bytes,
            content_type=content_type,
            body=value.body,
            expected_content_digest=expected_content_digest,
            expected_content_bytes=expected_content_bytes,
        )
    except Exception:
        raise BlobMockError("invalid_provider_result") from None


def _definition(value: BlobMockScenario) -> dict[str, Any]:
    return {
        "schema_version": "0.1",
        "kind": "blob-mock-scenario",
        "scope": {
            "organization_id": value.scope.organization_id,
            "environment_id": value.scope.environment_id,
        },
        "connection_id": value.connection_id,
        "connection_revision": value.connection_revision,
        "operation": value.operation,
        "expected_object_key": value.expected_object_key,
        "status": value.status,
        "content_digest": value.content_digest,
        "content_bytes": value.content_bytes,
        "content_type": value.content_type,
        "body_base64": base64.b64encode(value.body).decode("ascii"),
        "expected_content_digest": value.expected_content_digest,
        "expected_content_bytes": value.expected_content_bytes,
    }


def blob_scenario_digest(
    value: BlobMockScenario, *, max_bytes: int = HARD_MAX_BYTES
) -> str:
    """Hash a validated scenario. Default ceiling is the hard 4 MiB bound."""
    return digest(_definition(checked_blob_scenario(value, max_bytes=max_bytes)))


class StaticBlobMockScenarios:
    """In-memory scenario catalog keyed by scope/connection/revision/operation."""

    def __init__(
        self,
        scenarios: tuple[BlobMockScenario, ...] = (),
        *,
        max_bytes: int = HARD_MAX_BYTES,
    ) -> None:
        self._items: dict[tuple[str, str, str, str, str], BlobMockScenario] = {}
        for scenario in scenarios:
            snap = checked_blob_scenario(scenario, max_bytes=max_bytes)
            key = (
                snap.scope.organization_id,
                snap.scope.environment_id,
                snap.connection_id,
                snap.connection_revision,
                snap.operation,
            )
            if key in self._items:
                raise ValueError("Duplicate blob mock scenario")
            self._items[key] = snap

    async def get(
        self, scope: Scope, connection_id: str, connection_revision: str, operation: str
    ) -> BlobMockScenario | None:
        selected = _scope(scope)
        return self._items.get(
            (
                selected.organization_id,
                selected.environment_id,
                _identifier(connection_id),
                _identifier(connection_revision),
                operation,
            )
        )
