"""Contract freeze for BindingRevision and production provider ports (ADR 0080)."""

from __future__ import annotations

from typing import Any

import pytest
from pydantic import ValidationError

from nexusflow.contracts.models import Scope
from nexusflow.modules.package_promotion.binding_types import (
    ArtifactBytes,
    ArtifactStorePort,
    BindingRepositoryPort,
    BindingRevisionMetadata,
    BindingRevisionPage,
    BindingRevisionRecord,
    BindingRevisionWrite,
    ConnectionBindingEntry,
    PrivateCredentialHandle,
    SecretReferenceResolverPort,
    WorkerCapabilityPort,
    assert_no_secret_values,
)

DIGEST = "sha256:" + ("a" * 64)
SCOPE = Scope(organization_id="acme", environment_id="uat")
TIMESTAMP = "2026-12-12T00:00:00Z"


def valid_write(**entry_overrides: Any) -> BindingRevisionWrite:
    entry = {
        "declaration_name": "approvals-http",
        "connector_kind": "http",
        "connection_id": "uat-approvals",
        "connection_revision": "v3",
        "secret_reference": "kv-approvals-bearer",
    }
    entry.update(entry_overrides)
    return BindingRevisionWrite.model_validate({"connections": (entry,)})


def test_binding_revision_accepts_secret_references_only() -> None:
    write = valid_write()
    assert_no_secret_values(write)
    assert write.connections[0].secret_reference == "kv-approvals-bearer"
    dumped = write.model_dump()
    assert "token" not in dumped
    assert "password" not in dumped
    assert "Bearer" not in repr(write)


def test_binding_revision_rejects_blank_and_duplicate_declarations() -> None:
    with pytest.raises(ValidationError):
        valid_write(secret_reference="   ")
    with pytest.raises(ValidationError):
        BindingRevisionWrite.model_validate(
            {
                "connections": (
                    {
                        "declaration_name": "shared",
                        "connector_kind": "http",
                        "connection_id": "a",
                        "connection_revision": "v1",
                    },
                    {
                        "declaration_name": "shared",
                        "connector_kind": "sql",
                        "connection_id": "b",
                        "connection_revision": "v1",
                    },
                )
            }
        )


def test_binding_revision_rejects_embedded_secret_material() -> None:
    write = valid_write()
    hostile = write.model_dump(mode="json")
    hostile["connections"][0]["password"] = "super-secret"
    with pytest.raises(ValueError, match="secret fields"):
        assert_no_secret_values(hostile)
    with pytest.raises(ValueError, match="secret values"):
        assert_no_secret_values(
            {
                "connections": [
                    {
                        "declaration_name": "approvals-http",
                        "connector_kind": "http",
                        "connection_id": "uat-approvals",
                        "connection_revision": "v3",
                        "notes": "Authorization: Bearer leaked-token",
                    }
                ]
            }
        )


def test_metadata_and_page_contracts() -> None:
    metadata = BindingRevisionMetadata.model_validate(
        {
            "project_id": "welcome",
            "binding_revision": "uat-bind-1",
            "revision": 1,
            "bindings_digest": DIGEST,
            "actor_id": "admin",
            "created_at": TIMESTAMP,
        }
    )
    page = BindingRevisionPage.model_validate(
        {"items": (metadata.model_dump(),), "next_before_revision": None}
    )
    assert page.items[0].binding_revision == "uat-bind-1"
    record = BindingRevisionRecord(metadata=metadata, write=valid_write(secret_reference=None))
    assert record.write.connections[0].secret_reference is None


def test_production_provider_ports_are_runtime_checkable() -> None:
    class Bindings:
        def put(self, scope, project_id, binding_revision, write, actor_id):
            return BindingRevisionMetadata.model_validate(
                {
                    "project_id": project_id,
                    "binding_revision": binding_revision,
                    "revision": 1,
                    "bindings_digest": DIGEST,
                    "actor_id": actor_id,
                    "created_at": TIMESTAMP,
                }
            )

        def get(self, scope, project_id, binding_revision):
            return BindingRevisionRecord(
                metadata=self.put(scope, project_id, binding_revision, valid_write(), "a"),
                write=valid_write(),
            )

        def list(self, scope, project_id, limit=50, before_revision=None):
            return BindingRevisionPage(items=(), next_before_revision=None)

    class Artifacts:
        def get(self, scope, digest):
            return ArtifactBytes(digest=digest, content=b"zip")

    class Secrets:
        def resolve(self, scope, secret_reference):
            return PrivateCredentialHandle(scheme="Bearer", material="not-logged")

    class Capabilities:
        def supports(self, scope, project_id, runtime_version, required_capabilities):
            return runtime_version == "proof.v1"

    assert isinstance(Bindings(), BindingRepositoryPort)
    assert isinstance(Artifacts(), ArtifactStorePort)
    assert isinstance(Secrets(), SecretReferenceResolverPort)
    assert isinstance(Capabilities(), WorkerCapabilityPort)

    handle = Secrets().resolve(SCOPE, "kv-approvals-bearer")
    assert "not-logged" not in repr(handle)
    assert handle.scheme == "Bearer"


def test_connection_binding_entry_requires_known_connector_kind() -> None:
    with pytest.raises(ValidationError):
        ConnectionBindingEntry.model_validate(
            {
                "declaration_name": "x",
                "connector_kind": "kafka",
                "connection_id": "c",
                "connection_revision": "v1",
            }
        )
