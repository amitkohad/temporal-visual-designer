"""Local/fake SecretReferenceResolverPort (ADR 0080 / F09-T02b).

Resolves opaque secret_reference labels to worker-private credential handles.
Never logs, serializes, or embeds secret material in errors or API payloads.
"""

from __future__ import annotations

import json
import os
from pathlib import Path
from threading import RLock

from pydantic import TypeAdapter, ValidationError

from nexusflow.contracts.models import Identifier, Scope
from nexusflow.modules.package_promotion.binding_types import (
    PrivateCredentialHandle,
    SecretReferenceResolverPort,
)
from nexusflow.modules.package_promotion.types import ActivationError

_SCHEMES = frozenset({"Bearer", "Basic", "opaque"})
_MAX_BYTES = 1_048_576
_MAX_ENTRIES = 1000
_SCHEMA_VERSION = "0.1"


def _require_reference(secret_reference: str) -> str:
    try:
        return TypeAdapter(Identifier).validate_python(secret_reference, strict=True)
    except (ValidationError, TypeError, ValueError):
        raise ActivationError("invalid_request", "Secret reference is invalid") from None


def _require_handle(scheme: str, material: str) -> PrivateCredentialHandle:
    if scheme not in _SCHEMES or not isinstance(material, str) or not material.strip():
        raise ActivationError("invalid_request", "Secret credential is invalid")
    if len(material) > 16_384:
        raise ActivationError("invalid_request", "Secret credential is invalid")
    return PrivateCredentialHandle(scheme=scheme, material=material)


class MemorySecretReferenceResolver:
    """In-memory scoped secret-reference map for local/fake conformance."""

    def __init__(self, *, maximum_entries: int = _MAX_ENTRIES) -> None:
        if maximum_entries < 1 or maximum_entries > _MAX_ENTRIES:
            raise ValueError("maximum_entries out of range")
        self._lock = RLock()
        self._maximum_entries = maximum_entries
        self._items: dict[tuple[str, str, str], PrivateCredentialHandle] = {}

    def put(self, scope: Scope, secret_reference: str, *, scheme: str, material: str) -> None:
        selected = _require_reference(secret_reference)
        handle = _require_handle(scheme, material)
        key = (scope.organization_id, scope.environment_id, selected)
        with self._lock:
            if key not in self._items and len(self._items) >= self._maximum_entries:
                raise ActivationError("conflict", "Secret reference quota exceeded")
            self._items[key] = handle

    def resolve(self, scope: Scope, secret_reference: str) -> PrivateCredentialHandle:
        selected = _require_reference(secret_reference)
        key = (scope.organization_id, scope.environment_id, selected)
        with self._lock:
            handle = self._items.get(key)
        if handle is None:
            raise ActivationError("not_found", "Secret reference was not found")
        return handle


class LocalFileSecretReferenceResolver:
    """Dev JSON map under an installation path; tokens never enter logs or errors."""

    def __init__(self, path: Path, scope: Scope) -> None:
        if type(scope) is not Scope:
            raise ValueError("Invalid secret-reference scope")
        if path.is_symlink():
            raise ValueError("Invalid local secret-reference path")
        self.path = path
        self.scope = Scope.model_validate(
            {
                "organization_id": scope.organization_id,
                "environment_id": scope.environment_id,
            },
            strict=True,
        )
        self._lock = RLock()

    def put(self, secret_reference: str, *, scheme: str, material: str) -> None:
        selected = _require_reference(secret_reference)
        handle = _require_handle(scheme, material)
        with self._lock:
            existing = self._load(missing_ok=True)
            existing[selected] = handle
            if len(existing) > _MAX_ENTRIES:
                raise ActivationError("conflict", "Secret reference quota exceeded")
            self._save(existing)

    def resolve(self, scope: Scope, secret_reference: str) -> PrivateCredentialHandle:
        if scope != self.scope:
            raise ActivationError("not_found", "Secret reference was not found")
        selected = _require_reference(secret_reference)
        with self._lock:
            existing = self._load(missing_ok=False)
            handle = existing.get(selected)
        if handle is None:
            raise ActivationError("not_found", "Secret reference was not found")
        return handle

    def _load(self, *, missing_ok: bool) -> dict[str, PrivateCredentialHandle]:
        if self.path.is_symlink():
            raise ActivationError("unavailable", "Secret storage is unavailable")
        if not self.path.exists():
            if missing_ok:
                return {}
            raise ActivationError("not_found", "Secret reference was not found")
        try:
            encoded = self.path.read_bytes()
            if len(encoded) > _MAX_BYTES:
                raise ValueError
            document = json.loads(encoded)
            if (
                not isinstance(document, dict)
                or document.get("schema_version") != _SCHEMA_VERSION
                or not isinstance(document.get("secrets"), dict)
                or len(document["secrets"]) > _MAX_ENTRIES
            ):
                raise ValueError
            result: dict[str, PrivateCredentialHandle] = {}
            for reference, entry in document["secrets"].items():
                selected = TypeAdapter(Identifier).validate_python(reference, strict=True)
                if (
                    not isinstance(entry, dict)
                    or set(entry) != {"scheme", "material"}
                    or entry["scheme"] not in _SCHEMES
                    or not isinstance(entry["material"], str)
                ):
                    raise ValueError
                result[selected] = PrivateCredentialHandle(
                    scheme=entry["scheme"], material=entry["material"]
                )
            return result
        except ActivationError:
            raise
        except Exception:
            raise ActivationError("unavailable", "Secret storage is unavailable") from None

    def _save(self, items: dict[str, PrivateCredentialHandle]) -> None:
        payload = {
            "schema_version": _SCHEMA_VERSION,
            "secrets": {
                key: {"scheme": value.scheme, "material": value.material}
                for key, value in sorted(items.items())
            },
        }
        encoded = (json.dumps(payload, indent=2, sort_keys=True) + "\n").encode("utf-8")
        if len(encoded) > _MAX_BYTES:
            raise ActivationError("invalid_request", "Secret map exceeds size limit")
        temporary = self.path.with_name(self.path.name + ".tmp")
        try:
            if temporary.is_symlink() or temporary.exists():
                temporary.unlink()
            with temporary.open("xb") as stream:
                stream.write(encoded)
                stream.flush()
                os.fsync(stream.fileno())
            temporary.replace(self.path)
        except ActivationError:
            raise
        except Exception:
            raise ActivationError("unavailable", "Secret storage is unavailable") from None


def assert_secret_reference_resolver(port: object) -> SecretReferenceResolverPort:
    if not isinstance(port, SecretReferenceResolverPort):
        raise TypeError("Object does not implement SecretReferenceResolverPort")
    return port
