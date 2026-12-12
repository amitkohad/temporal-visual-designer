"""F10-T01 contract freeze: shapes, Protocol surface, ownership fixtures."""

from __future__ import annotations

import json
from pathlib import Path

import pytest
from pydantic import ValidationError

from nexusflow.contracts.models import Scope
from nexusflow.modules.operations_portability.admission import FakeAdmissionPolicy
from nexusflow.modules.operations_portability.diagnostics import MemoryDiagnostics
from nexusflow.modules.operations_portability.lifecycle import FakeLifecycle
from nexusflow.modules.operations_portability.placement import FakePlacementResolver
from nexusflow.modules.operations_portability.protocol_asserts import (
    assert_admission_policy,
    assert_diagnostics_port,
    assert_drain_controller,
    assert_placement_resolver,
    assert_readiness_reporter,
)
from nexusflow.modules.operations_portability.service import OperationsPortabilityService
from nexusflow.modules.operations_portability.types import (
    AdmissionBudget,
    AdmissionDecision,
    AdmissionPolicy,
    DiagnosticsPort,
    DrainController,
    DrainStatus,
    OperationsError,
    PlacementOverride,
    PlacementResolver,
    PlacementTarget,
    ReadinessComponent,
    ReadinessReport,
    ReadinessReporter,
    RecoveryResponsibility,
)

FIXTURES = (
    Path(__file__).resolve().parents[2]
    / "modules"
    / "10-operations-portability"
    / "contracts"
    / "fixtures"
)


def _load(name: str) -> dict:
    return json.loads((FIXTURES / name).read_text(encoding="utf-8"))


def _placement(scope: Scope, body: dict) -> PlacementTarget:
    return PlacementTarget(scope=scope, **body)


def test_placement_target_is_frozen_and_scoped():
    scope = Scope(organization_id="acme", environment_id="dev")
    target = PlacementTarget(
        scope=scope,
        temporal_namespace="acme-dev",
        task_queue="acme-dev-q",
        worker_pool="shared-a",
        placement_generation=1,
    )
    with pytest.raises(ValidationError):
        target.temporal_namespace = "other"  # type: ignore[misc]
    assert target.scope == scope


def test_admission_and_readiness_reject_extra_fields():
    scope = Scope(organization_id="acme", environment_id="dev")
    with pytest.raises(ValidationError):
        AdmissionBudget.model_validate(
            {"scope": scope.model_dump(), "max_concurrent": 1, "azure_sku": "P1"}
        )
    with pytest.raises(ValidationError):
        ReadinessReport.model_validate(
            {
                "ready": True,
                "scope": scope.model_dump(),
                "components": [],
                "correlation_id": "c1",
                "checked_at": "t0",
                "secret": "x",
            }
        )


def test_decision_and_drain_status_codes():
    scope = Scope(organization_id="acme", environment_id="dev")
    decision = AdmissionDecision(
        admitted=False,
        scope=scope,
        code="rejected_budget",
        message="Scope admission budget exhausted",
        in_flight=2,
        budget_remaining=0,
    )
    assert decision.admitted is False
    status = DrainStatus(
        scope=scope,
        phase="draining",
        accepted_work_ids=("w1",),
        rejecting_new=True,
        message="Scope is draining; new admissions are rejected",
    )
    assert status.rejecting_new is True
    component = ReadinessComponent(name="placement", ready=True, detail="ok")
    assert component.ready is True
    override = PlacementOverride(task_queue="attacker")
    assert override.temporal_namespace is None


def test_fake_adapters_satisfy_runtime_checkable_protocols():
    placement = FakePlacementResolver()
    admission = FakeAdmissionPolicy()
    lifecycle = FakeLifecycle(placement, admission)
    diagnostics = MemoryDiagnostics()
    assert isinstance(placement, PlacementResolver)
    assert isinstance(admission, AdmissionPolicy)
    assert isinstance(lifecycle, ReadinessReporter)
    assert isinstance(lifecycle, DrainController)
    assert isinstance(diagnostics, DiagnosticsPort)
    assert_placement_resolver(placement)
    assert_admission_policy(admission)
    assert_readiness_reporter(lifecycle)
    assert_drain_controller(lifecycle)
    assert_diagnostics_port(diagnostics)


def test_fixture_a01_placement_override_reject():
    data = _load("a01-placement-override-reject.json")
    scope = Scope.model_validate(data["scope"])
    service = OperationsPortabilityService()
    service.register_scope(_placement(scope, data["trusted_placement"]), max_concurrent=1)
    with pytest.raises(OperationsError) as error:
        service.resolve_placement(
            scope, override=PlacementOverride.model_validate(data["hostile_override"])
        )
    assert error.value.code == data["expected_error_code"]


def test_fixture_a02_independent_admission_budgets():
    data = _load("a02-admission-budgets.json")
    service = OperationsPortabilityService()
    for entry in data["scopes"]:
        scope = Scope.model_validate(entry["scope"])
        service.register_scope(
            PlacementTarget(
                scope=scope,
                temporal_namespace=f"{scope.organization_id}-{scope.environment_id}",
                task_queue=f"{scope.organization_id}-{scope.environment_id}-q",
                worker_pool=f"pool-{scope.organization_id}",
                placement_generation=1,
            ),
            max_concurrent=entry["max_concurrent"],
        )
        service.admit(scope, work_id=entry["first_work_id"], release_id="rel-1")
        second = service.try_admit(scope, work_id=entry["second_work_id"])
        assert second.code == entry["expected_second_code"]


def test_fixture_a03_recovery_responsibilities():
    data = _load("a03-recovery-responsibilities.json")
    responsibilities = tuple(
        RecoveryResponsibility.model_validate(item) for item in data["responsibilities"]
    )
    assert {item.domain for item in responsibilities} == {
        "definitions",
        "artifacts",
        "tasks",
        "activations",
        "pinned_work",
    }
    assert all(item.retained_across_drain_restart for item in responsibilities)
    service = OperationsPortabilityService()
    scope = Scope(organization_id="acme", environment_id="dev")
    service.register_scope(
        PlacementTarget(
            scope=scope,
            temporal_namespace="acme-dev",
            task_queue="acme-dev-q",
            worker_pool="pool-acme",
            placement_generation=1,
        ),
        max_concurrent=2,
    )
    pinned = service.admit(scope, work_id="run-1", release_id="rel-9")
    service.begin_drain(scope)
    service.complete_restart(scope)
    assert service.resume(scope, "run-1") == pinned


def test_fixture_a04_diagnostics_redaction_rules():
    data = _load("a04-diagnostics-redaction.json")
    assert "secret" in data["forbidden_attribute_tokens"]
    assert "work_id" in data["forbidden_metric_label_keys"]
    assert "organization_id" in data["allowed_metric_label_keys"]
    assert "azure" in data["forbidden_imports"]


def test_fixture_a05_incompatible_migration():
    data = _load("a05-incompatible-migration.json")
    scope = Scope.model_validate(data["scope"])
    service = OperationsPortabilityService()
    service.register_scope(_placement(scope, data["original_placement"]), max_concurrent=2)
    service.admit(scope, work_id=data["pinned_work_id"], release_id="rel-1")
    service.replace_placement_for_new_work(_placement(scope, data["replacement_placement"]))
    resumed = service.resume(scope, data["pinned_work_id"])
    assert resumed.placement == _placement(scope, data["original_placement"])
    with pytest.raises(OperationsError) as error:
        service.diagnose_migration(scope, data["pinned_work_id"])
    assert error.value.code == data["expected_diagnose_error_code"]


def test_contracts_path_documents_no_provisioning_apis():
    readme = (FIXTURES.parent / "README.md").read_text(encoding="utf-8").lower()
    mapping = (FIXTURES.parent / "mapping.md").read_text(encoding="utf-8").lower()
    assert "no provisioning" in readme
    assert "no namespace/queue/worker provisioning" in mapping
    for path in FIXTURES.glob("*.json"):
        payload = json.loads(path.read_text(encoding="utf-8"))
        blob = json.dumps(payload).lower()
        assert "azure_sku" not in blob
        assert "provision_namespace" not in blob
        assert "create_cluster" not in blob
