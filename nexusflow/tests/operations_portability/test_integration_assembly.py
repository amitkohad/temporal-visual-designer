"""F10-T05 assembly: provider ports + fake identity/registry/task stubs (no Temporal)."""

from __future__ import annotations

from pathlib import Path

import pytest

from nexusflow.contracts.models import Scope
from nexusflow.modules.operations_portability.adapters import assert_no_cloud_sdk_imports
from nexusflow.modules.operations_portability.integration import (
    AssembledOperations,
    FakeIdentityPort,
    FakeRegistryPort,
    FakeTaskPort,
    assemble_operations_integration,
)
from nexusflow.modules.operations_portability.types import (
    OperationsError,
    PlacementOverride,
    PlacementTarget,
)

OWNERSHIP_INTEGRATION = (
    Path(__file__).resolve().parents[2]
    / "modules"
    / "10-operations-portability"
    / "integration"
)


def _target(org: str, env: str, *, generation: int = 1) -> PlacementTarget:
    scope = Scope(organization_id=org, environment_id=env)
    suffix = f"{org}-{env}"
    return PlacementTarget(
        scope=scope,
        temporal_namespace=suffix,
        task_queue=f"{suffix}-q",
        worker_pool=f"pool-{org}",
        placement_generation=generation,
    )


def test_ownership_integration_readme_exists() -> None:
    readme = OWNERSHIP_INTEGRATION / "README.md"
    assert readme.is_file()
    text = readme.read_text(encoding="utf-8")
    assert "assemble_operations_integration" in text
    assert "open_disposable_runtime" in text
    assert "No Azure" in text or "no Azure" in text.lower()


def test_assembly_has_no_cloud_sdk_imports() -> None:
    root = Path(__file__).resolve().parents[2] / "modules" / "operations_portability"
    assert_no_cloud_sdk_imports(root)


def test_assemble_operations_integration_wires_prerequisites() -> None:
    assembled = assemble_operations_integration()
    assert isinstance(assembled, AssembledOperations)
    assert isinstance(assembled.identity, FakeIdentityPort)
    assert isinstance(assembled.registry, FakeRegistryPort)
    assert isinstance(assembled.tasks, FakeTaskPort)
    acme = _target("acme", "dev")
    assert assembled.identity.principal_for(acme.scope) == "local-demo-user"
    assert assembled.registry.list_capabilities(acme.scope) == ("proof.dispatch",)
    assert assembled.tasks.open_task_count(acme.scope) == 0


def test_assembled_ports_cover_a01_through_a05() -> None:
    assembled = assemble_operations_integration()
    acme = _target("acme", "dev")
    globex = _target("globex", "dev")
    assembled.register_scope(acme, max_concurrent=1)
    assembled.register_scope(globex, max_concurrent=1)
    service = assembled.service

    # A01
    with pytest.raises(OperationsError) as forbidden:
        service.resolve_placement(
            acme.scope, override=PlacementOverride(temporal_namespace="evil")
        )
    assert forbidden.value.code == "forbidden"
    assert service.resolve_placement(acme.scope) == acme

    # A02
    service.admit(acme.scope, work_id="a1", release_id="r1")
    assert service.try_admit(acme.scope, work_id="a2").code == "rejected_budget"
    assert service.admit(globex.scope, work_id="g1", release_id="r1").work_id == "g1"

    # A03
    service.begin_drain(acme.scope)
    assert service.try_admit(acme.scope, work_id="a3").code == "rejected_draining"
    service.complete_restart(acme.scope)
    assert service.resume(acme.scope, "a1").work_id == "a1"

    # A04
    assert assembled.bindings.diagnostics is not None
    events = assembled.bindings.diagnostics.events()
    assert any(event.work_id == "a1" for event in events)
    assert all("secret" not in event.detail.lower() for event in events)

    # A05
    replacement = PlacementTarget(
        scope=acme.scope,
        temporal_namespace=acme.temporal_namespace,
        task_queue="acme-dev-q-b",
        worker_pool=acme.worker_pool,
        placement_generation=2,
    )
    service.replace_placement_for_new_work(replacement)
    assert service.resume(acme.scope, "a1").placement == acme
    with pytest.raises(OperationsError) as migrate:
        service.diagnose_migration(acme.scope, "a1")
    assert migrate.value.code == "incompatible_dependency"
