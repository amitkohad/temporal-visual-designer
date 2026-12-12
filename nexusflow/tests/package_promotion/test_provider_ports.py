"""Local/fake ADR 0080 production provider port conformance."""

from __future__ import annotations

import hashlib

import pytest

from nexusflow.contracts.graph import GRAPH_REQUIRED_CAPABILITIES, GRAPH_RUNTIME_VERSION
from nexusflow.contracts.models import Scope
from nexusflow.modules.package_promotion.artifacts import (
    CatalogArtifactStore,
    MemoryArtifactStore,
    assert_artifact_store,
)
from nexusflow.modules.package_promotion.binding_types import (
    ArtifactStorePort,
    BindingRepositoryPort,
    SecretReferenceResolverPort,
    WorkerCapabilityPort,
)
from nexusflow.modules.package_promotion.bindings import SQLiteBindingRepository
from nexusflow.modules.package_promotion.secret_references import (
    LocalFileSecretReferenceResolver,
    MemorySecretReferenceResolver,
    assert_secret_reference_resolver,
)
from nexusflow.modules.package_promotion.types import ActivationError
from nexusflow.modules.package_promotion.worker_capabilities import (
    StaticWorkerCapabilities,
    assert_worker_capability_port,
)

DEV = Scope(organization_id="acme", environment_id="dev")
UAT = Scope(organization_id="acme", environment_id="uat")


def _digest(content: bytes) -> str:
    return "sha256:" + hashlib.sha256(content).hexdigest()


def test_memory_artifact_store_is_scoped_cas() -> None:
    store = MemoryArtifactStore()
    assert isinstance(store, ArtifactStorePort)
    assert_artifact_store(store)
    content = b"PK\x03\x04approved-bytes"
    digest = _digest(content)
    assert store.put(DEV, digest, content).content == content
    assert store.put(DEV, digest, content).digest == digest  # exact retry
    assert store.get(DEV, digest).digest == digest
    with pytest.raises(ActivationError) as missing:
        store.get(UAT, digest)
    assert missing.value.code == "not_found"
    with pytest.raises(ActivationError) as mismatch:
        store.put(DEV, digest, b"different-bytes")
    assert mismatch.value.code == "invalid_request"
    with pytest.raises(ActivationError) as bad:
        store.put(DEV, "not-a-digest", content)
    assert bad.value.code == "invalid_request"


def test_catalog_artifact_store_requires_published_digest(tmp_path) -> None:
    from nexusflow.modules.activity_catalog.catalog_repository import SQLiteCatalogRepository
    from nexusflow.modules.activity_catalog.types import CatalogError

    catalog = SQLiteCatalogRepository(tmp_path / "catalog.db")
    store = CatalogArtifactStore(catalog)
    assert isinstance(store, ArtifactStorePort)
    digest = _digest(b"missing")
    with pytest.raises(ActivationError) as missing:
        store.get(DEV, digest)
    assert missing.value.code == "not_found"

    # Unavailable path: catalog raises unexpected storage failure via withdrawn export.
    class Broken:
        def by_digest(self, scope, digest):
            raise CatalogError("unavailable", "down")

        def export(self, scope, reference, usage_id=None):
            raise CatalogError("unavailable", "down")

    broken = CatalogArtifactStore(Broken())  # type: ignore[arg-type]
    with pytest.raises(ActivationError) as unavailable:
        broken.get(DEV, digest)
    assert unavailable.value.code == "unavailable"
    catalog.close()


def test_secret_reference_resolver_never_echoes_material(tmp_path) -> None:
    memory = MemorySecretReferenceResolver()
    assert isinstance(memory, SecretReferenceResolverPort)
    assert_secret_reference_resolver(memory)
    memory.put(DEV, "kv-bearer", scheme="Bearer", material="super-secret-token")
    handle = memory.resolve(DEV, "kv-bearer")
    assert handle.scheme == "Bearer"
    assert "super-secret-token" not in repr(handle)
    assert "super-secret-token" not in str(handle)
    with pytest.raises(ActivationError) as missing:
        memory.resolve(UAT, "kv-bearer")
    assert missing.value.code == "not_found"
    assert "super-secret-token" not in str(missing.value)
    assert "super-secret-token" not in repr(missing.value)

    path = tmp_path / "secret-refs.json"
    files = LocalFileSecretReferenceResolver(path, DEV)
    assert isinstance(files, SecretReferenceResolverPort)
    files.put("kv-basic", scheme="Basic", material="user:pass-secret")
    again = files.resolve(DEV, "kv-basic")
    assert again.scheme == "Basic"
    assert "user:pass-secret" not in repr(again)
    with pytest.raises(ActivationError) as cross:
        files.resolve(UAT, "kv-basic")
    assert cross.value.code == "not_found"
    # File may store material; resolver errors/repr must never echo it.
    with pytest.raises(ActivationError) as invalid:
        memory.resolve(DEV, "!!!")
    assert invalid.value.code == "invalid_request"
    assert "super-secret-token" not in str(invalid.value)
    assert "user:pass-secret" not in repr(again)


def test_worker_capability_discovery() -> None:
    capabilities = StaticWorkerCapabilities(
        capabilities=frozenset(GRAPH_REQUIRED_CAPABILITIES),
        runtimes=frozenset({"proof.v1", GRAPH_RUNTIME_VERSION}),
    )
    assert isinstance(capabilities, WorkerCapabilityPort)
    assert_worker_capability_port(capabilities)
    assert capabilities.supports(DEV, "welcome", "proof.v1", ()) is True
    assert (
        capabilities.supports(DEV, "welcome", GRAPH_RUNTIME_VERSION, GRAPH_REQUIRED_CAPABILITIES)
        is True
    )
    assert (
        capabilities.supports(DEV, "welcome", GRAPH_RUNTIME_VERSION, ("missing.capability",))
        is False
    )
    assert capabilities.supports(DEV, "welcome", "unknown.v9", ()) is False
    empty = StaticWorkerCapabilities(capabilities=(), runtimes=("proof.v1",))
    assert empty.supports(DEV, "welcome", "proof.v1", ()) is True
    assert empty.supports(DEV, "welcome", "proof.v1", ("x",)) is False


def test_provider_ports_compose_with_binding_repository(tmp_path) -> None:
    bindings = SQLiteBindingRepository(tmp_path / "bindings.db")
    artifacts = MemoryArtifactStore()
    secrets = MemorySecretReferenceResolver()
    capabilities = StaticWorkerCapabilities(
        capabilities=frozenset({"connector.http.json.v1"}),
        runtimes=("proof.v1", "graph.v1"),
    )
    assert isinstance(bindings, BindingRepositoryPort)
    assert isinstance(artifacts, ArtifactStorePort)
    assert isinstance(secrets, SecretReferenceResolverPort)
    assert isinstance(capabilities, WorkerCapabilityPort)
    content = b"compose-artifact"
    digest = _digest(content)
    artifacts.put(DEV, digest, content)
    secrets.put(DEV, "compose-ref", scheme="opaque", material="compose-secret")
    assert artifacts.get(DEV, digest).content == content
    handle = secrets.resolve(DEV, "compose-ref")
    assert "compose-secret" not in repr(handle)
    assert capabilities.supports(DEV, "hr", "proof.v1", ("connector.http.json.v1",))
    bindings.close()
