"""Optional ActivationRequest.binding_revision_id existence checks (ADR 0081)."""

from __future__ import annotations

import json

import pytest

from nexusflow.contracts import Scope
from nexusflow.modules.activity_catalog.catalog_repository import SQLiteCatalogRepository
from nexusflow.modules.package_promotion.binding_types import BindingRevisionWrite
from nexusflow.modules.package_promotion.bindings import SQLiteBindingRepository
from nexusflow.modules.package_promotion.readiness import ProofActivationReadiness
from nexusflow.modules.package_promotion.repository import SQLiteActivationRepository
from nexusflow.modules.package_promotion.service import ActivatedReleaseResolver, ActivationService
from nexusflow.modules.package_promotion.types import ActivationError, ActivationRequest
from nexusflow.modules.project_versioning.repository import SQLiteProjectRepository
from nexusflow.modules.project_versioning.service import ProjectService
from nexusflow.modules.project_versioning.types import ResolvedArtifact
from nexusflow.modules.project_versioning.validation import BuiltinContentValidator

SCOPE = Scope(organization_id="acme", environment_id="dev")
OTHER = Scope(organization_id="other", environment_id="dev")


class Authorization:
    def authorize(self, scope, permission, project):
        return "author-1"


class Configurations:
    def supports(self, scope, project, revision, schema):
        return True


class Capabilities:
    def supports(self, scope, manifest):
        return True


class Artifacts:
    def resolve(self, reference):
        return ResolvedArtifact(reference)


def content():
    return {
        "schema_version": "0.1",
        "workflows": [
            {
                "schema_version": "0.1",
                "workflow_id": "onboarding",
                "input_schema": {"type": "object"},
                "output_schema": {"type": "object"},
                "start_definitions": [{"start_id": "manual", "node_id": "start", "kind": "manual"}],
                "nodes": [
                    {
                        "node_id": "start",
                        "kind": "start",
                        "named_ports": {"inputs": [], "outputs": ["out"]},
                        "input_mapping": {},
                    },
                    {
                        "node_id": "end",
                        "kind": "end",
                        "named_ports": {"inputs": ["in"], "outputs": []},
                        "input_mapping": {},
                    },
                ],
                "edges": [
                    {
                        "source_node_id": "start",
                        "source_port": "out",
                        "target_node_id": "end",
                        "target_port": "in",
                    }
                ],
                "error_routes": [],
            }
        ],
        "layout": {},
    }


@pytest.fixture
def system(tmp_path):
    projects = SQLiteProjectRepository(tmp_path / "projects.db")
    activations = SQLiteActivationRepository(tmp_path / "activations.db")
    catalog = SQLiteCatalogRepository(tmp_path / "catalog.db")
    bindings = SQLiteBindingRepository(tmp_path / "bindings.db")
    auth = Authorization()
    publisher = ProjectService(projects, auth, BuiltinContentValidator(), Artifacts())
    created = publisher.create(SCOPE, "hr", "HR", json.dumps(content()))
    release = publisher.publish(SCOPE, "hr", created.number, "a")
    readiness = ProofActivationReadiness(catalog, Capabilities(), Configurations(), bindings)
    service = ActivationService(activations, projects, auth, readiness)
    yield service, release, bindings, activations
    projects.close()
    activations.close()
    catalog.close()
    bindings.close()


def activate(release, revision=0, operation="act-1", **kwargs):
    return ActivationRequest(
        project_id="hr",
        release_id=release.release_id,
        configuration_revision="cfg-1",
        operation_id=operation,
        expected_revision=revision,
        **kwargs,
    )


def test_legacy_activation_omits_binding_pin(system):
    service, release, _, activations = system
    record = service.apply(SCOPE, activate(release))
    assert record.request.binding_revision_id is None
    summary = activations.operation(SCOPE, "hr", "act-1")
    assert summary.binding_revision_id is None
    assert "binding_revision_id" not in summary.model_dump(mode="json")
    binding, _ = ActivatedReleaseResolver(service.repository).resolve(SCOPE, "hr", "onboarding")
    assert binding.binding_revision_id is None
    assert binding.configuration_revision == "cfg-1"


def test_pinned_binding_must_exist_and_survives_retry(system):
    service, release, bindings, activations = system
    bindings.put(
        SCOPE, "hr", "bind-1", BindingRevisionWrite.model_validate({"connections": ()}), "a"
    )
    first = service.apply(SCOPE, activate(release, binding_revision_id="bind-1"))
    assert first.request.binding_revision_id == "bind-1"
    retry = service.apply(SCOPE, activate(release, binding_revision_id="bind-1", operation="act-1"))
    assert retry.actor_id == first.actor_id and retry.created_at == first.created_at
    summary = activations.operation(SCOPE, "hr", "act-1")
    assert summary.binding_revision_id == "bind-1"
    history = activations.history_page(SCOPE, "hr", limit=10)
    assert history.items[0].binding_revision_id == "bind-1"
    binding, _ = ActivatedReleaseResolver(service.repository, bindings).resolve(
        SCOPE, "hr", "onboarding"
    )
    assert binding.binding_revision_id == "bind-1"
    with pytest.raises(ActivationError) as missing_provider:
        ActivatedReleaseResolver(service.repository).resolve(SCOPE, "hr", "onboarding")
    assert missing_provider.value.code == "unavailable"


def test_start_resolve_rechecks_missing_binding_pin(system):
    service, release, bindings, _ = system
    bindings.put(
        SCOPE, "hr", "bind-1", BindingRevisionWrite.model_validate({"connections": ()}), "a"
    )
    service.apply(SCOPE, activate(release, binding_revision_id="bind-1"))

    class Gone:
        def get(self, scope, project, revision):
            raise ActivationError("not_found", "gone")

    with pytest.raises(ActivationError) as error:
        ActivatedReleaseResolver(service.repository, Gone()).resolve(SCOPE, "hr", "onboarding")
    assert error.value.code == "not_found"


def test_missing_or_cross_scope_binding_is_incompatible(system):
    service, release, bindings, _ = system
    bindings.put(
        OTHER, "hr", "bind-1", BindingRevisionWrite.model_validate({"connections": ()}), "a"
    )
    with pytest.raises(ActivationError) as missing:
        service.apply(SCOPE, activate(release, binding_revision_id="missing"))
    assert missing.value.code == "incompatible_release"
    assert missing.value.issues[0].path == "/binding_revision_id"
    with pytest.raises(ActivationError) as isolated:
        service.apply(SCOPE, activate(release, binding_revision_id="bind-1", operation="act-iso"))
    assert isolated.value.code == "incompatible_release"
    assert service.current(SCOPE, "hr") is None


def test_pin_without_bindings_provider_fails_closed(tmp_path):
    projects = SQLiteProjectRepository(tmp_path / "projects.db")
    activations = SQLiteActivationRepository(tmp_path / "activations.db")
    catalog = SQLiteCatalogRepository(tmp_path / "catalog.db")
    auth = Authorization()
    publisher = ProjectService(projects, auth, BuiltinContentValidator(), Artifacts())
    created = publisher.create(SCOPE, "hr", "HR", json.dumps(content()))
    release = publisher.publish(SCOPE, "hr", created.number, "a")
    readiness = ProofActivationReadiness(catalog, Capabilities(), Configurations(), None)
    service = ActivationService(activations, projects, auth, readiness)
    with pytest.raises(ActivationError) as error:
        service.apply(SCOPE, activate(release, binding_revision_id="bind-1"))
    assert error.value.code == "incompatible_release"
    assert error.value.issues[0].code == "unavailable_binding"
    projects.close()
    activations.close()
    catalog.close()


def test_changed_binding_pin_conflicts_and_rollback_rechecks(system):
    service, release, bindings, _ = system
    bindings.put(
        SCOPE, "hr", "bind-1", BindingRevisionWrite.model_validate({"connections": ()}), "a"
    )
    bindings.put(
        SCOPE, "hr", "bind-2", BindingRevisionWrite.model_validate({"connections": ()}), "a"
    )
    first = service.apply(SCOPE, activate(release, binding_revision_id="bind-1"))
    with pytest.raises(ActivationError) as conflict:
        service.apply(
            SCOPE,
            activate(release, binding_revision_id="bind-2", operation="act-1"),
        )
    assert conflict.value.code == "conflict"
    rollback = service.apply(
        SCOPE,
        activate(
            release,
            revision=first.revision,
            operation="rollback-1",
            action="rollback",
            binding_revision_id="bind-2",
        ),
    )
    assert rollback.request.binding_revision_id == "bind-2"
    with pytest.raises(ActivationError):
        service.apply(
            SCOPE,
            activate(
                release,
                revision=rollback.revision,
                operation="rollback-missing",
                action="rollback",
                binding_revision_id="never-written",
            ),
        )
    binding, _ = ActivatedReleaseResolver(service.repository, bindings).resolve(
        SCOPE, "hr", "onboarding"
    )
    assert binding.configuration_revision == "cfg-1"
    assert binding.binding_revision_id == "bind-2"
