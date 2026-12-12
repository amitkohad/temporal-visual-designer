"""F10-T02 fake-port backend acceptance: routing, admission, lifecycle (A01/A02/A03/A05)."""

from __future__ import annotations

import ast
from pathlib import Path

import pytest

from nexusflow.contracts.models import Scope
from nexusflow.modules.operations_portability.backend import (
    FakeAdmissionPolicy,
    FakeLifecycle,
    FakePlacementResolver,
    OperationsPortabilityService,
)
from nexusflow.modules.operations_portability.protocol_asserts import (
    assert_admission_policy,
    assert_drain_controller,
    assert_placement_resolver,
    assert_readiness_reporter,
)
from nexusflow.modules.operations_portability.types import (
    OperationsError,
    PlacementOverride,
    PlacementTarget,
)

MODULE_ROOT = Path(__file__).resolve().parents[2] / "modules" / "operations_portability"


def _target(
    org: str,
    env: str,
    *,
    generation: int = 1,
    queue: str | None = None,
    namespace: str | None = None,
) -> PlacementTarget:
    scope = Scope(organization_id=org, environment_id=env)
    suffix = f"{org}-{env}"
    return PlacementTarget(
        scope=scope,
        temporal_namespace=namespace or suffix,
        task_queue=queue or f"{suffix}-q",
        worker_pool=f"pool-{org}",
        placement_generation=generation,
    )


def test_backend_reexports_compose_protocol_satisfying_fakes() -> None:
    placement = FakePlacementResolver()
    admission = FakeAdmissionPolicy()
    lifecycle = FakeLifecycle(placement, admission)
    assert_placement_resolver(placement)
    assert_admission_policy(admission)
    assert_readiness_reporter(lifecycle)
    assert_drain_controller(lifecycle)
    service = OperationsPortabilityService(placement=placement, admission=admission)
    assert isinstance(service.lifecycle, FakeLifecycle)
    assert service.placement is placement
    assert service.admission is admission


def test_a01_rejects_any_caller_supplied_destination_field() -> None:
    service = OperationsPortabilityService()
    target = _target("acme", "dev")
    service.register_scope(target, max_concurrent=2)
    for override in (
        PlacementOverride(temporal_namespace="evil"),
        PlacementOverride(task_queue="evil-q"),
        PlacementOverride(worker_pool="evil-pool"),
        PlacementOverride(temporal_namespace="evil", task_queue="evil-q"),
    ):
        with pytest.raises(OperationsError) as error:
            service.resolve_placement(target.scope, override=override)
        assert error.value.code == "forbidden"
    assert service.resolve_placement(target.scope) == target


def test_a02_finish_frees_budget_and_unknown_scope_rejects() -> None:
    service = OperationsPortabilityService()
    target = _target("acme", "dev")
    service.register_scope(target, max_concurrent=1)
    service.admit(target.scope, work_id="run-1", release_id="rel-1")
    assert service.try_admit(target.scope, work_id="run-2").code == "rejected_budget"
    service.finish(target.scope, "run-1")
    admitted = service.try_admit(target.scope, work_id="run-2")
    assert admitted.admitted is True
    assert admitted.code == "admitted"

    unknown = Scope(organization_id="missing", environment_id="dev")
    rejected = service.try_admit(unknown, work_id="x")
    assert rejected.code == "rejected_unknown_scope"


def test_a02_same_org_environments_are_independent() -> None:
    service = OperationsPortabilityService()
    dev = _target("acme", "dev")
    uat = _target("acme", "uat")
    service.register_scope(dev, max_concurrent=1)
    service.register_scope(uat, max_concurrent=1)
    service.admit(dev.scope, work_id="d1", release_id="r1")
    assert service.try_admit(dev.scope, work_id="d2").code == "rejected_budget"
    assert service.admit(uat.scope, work_id="u1", release_id="r1").work_id == "u1"


def test_a03_finish_during_drain_marks_drained_then_restart() -> None:
    service = OperationsPortabilityService()
    target = _target("acme", "dev")
    service.register_scope(target, max_concurrent=2)
    pinned = service.admit(target.scope, work_id="run-1", release_id="rel-9")
    draining = service.begin_drain(target.scope)
    assert draining.phase == "draining"
    assert service.try_admit(target.scope, work_id="run-2").code == "rejected_draining"
    service.finish(target.scope, "run-1")
    status = service.drain_status(target.scope)
    assert status.phase == "drained"
    assert status.accepted_work_ids == ()
    restarted = service.complete_restart(target.scope)
    assert restarted.phase == "accepting"
    with pytest.raises(OperationsError) as missing:
        service.resume(target.scope, "run-1")
    assert missing.value.code == "not_found"
    # New work can be admitted after restart once the pin was finished.
    assert service.admit(target.scope, work_id="run-3", release_id="rel-3").work_id == "run-3"
    assert pinned.work_id == "run-1"


def test_a03_restart_restores_unfinished_pins() -> None:
    service = OperationsPortabilityService()
    target = _target("acme", "dev")
    service.register_scope(target, max_concurrent=2)
    pinned = service.admit(target.scope, work_id="run-1", release_id="rel-9")
    service.begin_drain(target.scope)
    service.complete_restart(target.scope)
    assert service.resume(target.scope, "run-1") == pinned
    assert service.drain_status(target.scope).accepted_work_ids == ("run-1",)


def test_a05_namespace_change_also_blocks_silent_migration() -> None:
    service = OperationsPortabilityService()
    original = _target("acme", "dev", generation=1, namespace="acme-dev-a")
    service.register_scope(original, max_concurrent=2)
    service.admit(original.scope, work_id="run-1", release_id="rel-1")
    replacement = _target("acme", "dev", generation=2, namespace="acme-dev-b")
    service.replace_placement_for_new_work(replacement)
    assert service.resume(original.scope, "run-1").placement == original
    with pytest.raises(OperationsError) as error:
        service.diagnose_migration(original.scope, "run-1")
    assert error.value.code == "incompatible_dependency"
    assert service.admit(original.scope, work_id="run-2", release_id="rel-2").placement == (
        replacement
    )


def test_backend_modules_import_no_cloud_sdks() -> None:
    forbidden = {"azure", "boto3", "google", "opentelemetry", "applicationinsights"}
    for path in sorted(MODULE_ROOT.glob("*.py")):
        tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                names = {alias.name.split(".")[0] for alias in node.names}
            elif isinstance(node, ast.ImportFrom) and node.module:
                names = {node.module.split(".")[0]}
            else:
                continue
            assert not (names & forbidden), f"{path.name} imports {names & forbidden}"
    backend_init = MODULE_ROOT / "backend" / "__init__.py"
    tree = ast.parse(backend_init.read_text(encoding="utf-8"))
    assert tree is not None
