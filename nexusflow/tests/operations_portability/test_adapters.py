"""F10-T03 / F10-A04 provider conformance bindings (synthetic adapters only)."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from nexusflow.contracts.models import Scope
from nexusflow.modules.operations_portability.adapters import (
    assert_no_cloud_sdk_imports,
    bind_fake_providers,
)
from nexusflow.modules.operations_portability.types import (
    OperationsError,
    PlacementOverride,
    PlacementTarget,
    TelemetryEvent,
)

FIXTURES = (
    Path(__file__).resolve().parents[2]
    / "modules"
    / "10-operations-portability"
    / "contracts"
    / "fixtures"
)
ADAPTERS_OWNERSHIP = (
    Path(__file__).resolve().parents[2] / "modules" / "10-operations-portability" / "adapters"
)


def _load(name: str) -> dict:
    return json.loads((FIXTURES / name).read_text(encoding="utf-8"))


def test_bind_fake_providers_satisfies_all_ports() -> None:
    bindings = bind_fake_providers()
    assert bindings.diagnostics is not None
    assert bindings.service.diagnostics is bindings.diagnostics
    assert bindings.placement is bindings.service.placement
    assert bindings.admission is bindings.service.admission


def test_a04_fixture_executes_without_azure_or_secret_leakage() -> None:
    rules = _load("a04-diagnostics-redaction.json")
    assert "azure" in rules["forbidden_imports"]
    assert_no_cloud_sdk_imports()

    bindings = bind_fake_providers()
    scope = Scope(organization_id="acme", environment_id="dev")
    target = PlacementTarget(
        scope=scope,
        temporal_namespace="acme-dev",
        task_queue="acme-dev-q",
        worker_pool="pool-acme",
        placement_generation=1,
    )
    bindings.register_scope(target, max_concurrent=1)
    pinned = bindings.service.admit(scope, work_id="run-1", release_id="rel-1")
    assert pinned.work_id == "run-1"

    assert bindings.diagnostics is not None
    events = bindings.diagnostics.events()
    assert events
    admission = events[0]
    assert admission.kind == "admission"
    assert admission.work_id == "run-1"
    assert admission.release_id == "rel-1"
    assert all(
        token not in admission.detail.lower()
        for token in ("secret", "password", "token=", "apikey")
    )
    metrics = bindings.diagnostics.metrics()
    assert metrics
    label_keys = {key for key, _ in metrics[0].labels}
    for forbidden in rules["forbidden_metric_label_keys"]:
        assert forbidden not in label_keys

    with pytest.raises(OperationsError) as secret:
        bindings.diagnostics.emit_event(
            TelemetryEvent(
                kind="admission",
                scope=scope,
                correlation_id="corr-secret",
                recorded_at="2026-12-12T00:00:00Z",
                detail="ok",
                attributes=(("api_key", "leak"),),
            )
        )
    assert secret.value.code == "invalid_request"


def test_a04_hostile_override_still_forbidden_through_bindings() -> None:
    bindings = bind_fake_providers()
    scope = Scope(organization_id="acme", environment_id="dev")
    bindings.register_scope(
        PlacementTarget(
            scope=scope,
            temporal_namespace="acme-dev",
            task_queue="acme-dev-q",
            worker_pool="pool-acme",
            placement_generation=1,
        ),
        max_concurrent=1,
    )
    with pytest.raises(OperationsError) as error:
        bindings.service.resolve_placement(scope, override=PlacementOverride(task_queue="attacker"))
    assert error.value.code == "forbidden"


def test_adapters_ownership_path_has_no_infrastructure_files() -> None:
    assert (ADAPTERS_OWNERSHIP / "README.md").is_file()
    forbidden_suffixes = {".bicep", ".tf", ".tfvars", ".yml", ".yaml", ".json"}
    # README-only ownership tree; no infra templates.
    for path in ADAPTERS_OWNERSHIP.rglob("*"):
        if path.is_file():
            assert path.suffix.lower() not in forbidden_suffixes or path.name == "README.md"
            assert path.name.lower() not in {
                "main.bicep",
                "azuredeploy.json",
                "chart.yaml",
                "values.yaml",
            }
    text = (ADAPTERS_OWNERSHIP / "README.md").read_text(encoding="utf-8").lower()
    assert "no infrastructure" in text or "no azure" in text
