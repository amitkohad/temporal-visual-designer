"""Synthetic diagnostics / telemetry adapter conformance (F10-A04 / NF-T014)."""

from __future__ import annotations

import ast
from pathlib import Path

import pytest
from pydantic import ValidationError

from nexusflow.contracts.models import Scope
from nexusflow.modules.operations_portability.diagnostics import (
    MemoryDiagnostics,
    assert_diagnostics_port,
)
from nexusflow.modules.operations_portability.service import OperationsPortabilityService
from nexusflow.modules.operations_portability.types import (
    DiagnosticsPort,
    MetricSample,
    OperationsError,
    PlacementTarget,
    TelemetryEvent,
)

DEV = Scope(organization_id="acme", environment_id="dev")
MODULE_ROOT = Path(__file__).resolve().parents[2] / "modules" / "operations_portability"


def _target() -> PlacementTarget:
    return PlacementTarget(
        scope=DEV,
        temporal_namespace="acme-dev",
        task_queue="acme-dev-q",
        worker_pool="pool-acme",
        placement_generation=1,
    )


def test_memory_diagnostics_satisfies_protocol() -> None:
    port = MemoryDiagnostics()
    assert isinstance(port, DiagnosticsPort)
    assert_diagnostics_port(port)


def test_events_correlate_without_secret_fixtures() -> None:
    port = MemoryDiagnostics()
    event = TelemetryEvent(
        kind="admission",
        scope=DEV,
        correlation_id="corr-1",
        recorded_at="2026-12-12T00:00:00Z",
        work_id="run-1",
        release_id="rel-1",
        detail="Work admitted and pinned to trusted placement",
        attributes=(("task_queue", "acme-dev-q"),),
    )
    assert port.emit_event(event) == event
    assert port.events() == (event,)
    with pytest.raises(OperationsError) as secret_key:
        port.emit_event(event.model_copy(update={"attributes": (("api_key", "x"),)}))
    assert secret_key.value.code == "invalid_request"
    with pytest.raises(OperationsError) as secret_detail:
        port.emit_event(event.model_copy(update={"detail": "token=super-secret", "attributes": ()}))
    assert secret_detail.value.code == "invalid_request"
    assert port.events() == (event,)


def test_metric_labels_reject_high_cardinality_run_ids() -> None:
    with pytest.raises(ValidationError):
        MetricSample.model_validate(
            {
                "name": "admissions",
                "value": 1.0,
                "scope": DEV.model_dump(),
                "recorded_at": "2026-12-12T00:00:00Z",
                "labels": (("work_id", "run-1"),),
            }
        )
    port = MemoryDiagnostics()
    sample = MetricSample(
        name="admissions",
        value=1.0,
        scope=DEV,
        recorded_at="2026-12-12T00:00:00Z",
        labels=(
            ("organization_id", "acme"),
            ("environment_id", "dev"),
            ("release_id", "rel-1"),
            ("name", "admissions"),
        ),
    )
    assert port.record_metric(sample) == sample
    assert port.metrics() == (sample,)


def test_service_emits_synthetic_telemetry_on_admit_and_drain() -> None:
    diagnostics = MemoryDiagnostics()
    service = OperationsPortabilityService(diagnostics=diagnostics)
    service.register_scope(_target(), max_concurrent=1)
    pinned = service.admit(DEV, work_id="run-1", release_id="rel-9")
    assert pinned.work_id == "run-1"
    rejected = service.try_admit(DEV, work_id="run-2")
    assert rejected.code == "rejected_budget"
    service.begin_drain(DEV)

    kinds = [event.kind for event in diagnostics.events()]
    assert kinds == ["admission", "rejection", "drain"]
    admission = diagnostics.events()[0]
    assert admission.work_id == "run-1"
    assert admission.release_id == "rel-9"
    assert all("secret" not in event.detail.lower() for event in diagnostics.events())
    assert diagnostics.metrics()
    metric = diagnostics.metrics()[0]
    assert metric.name == "admissions"
    label_keys = {key for key, _ in metric.labels}
    assert "work_id" not in label_keys
    assert "run_id" not in label_keys


def test_operations_portability_modules_import_no_azure_sdk() -> None:
    forbidden = {
        "azure",
        "azure.monitor",
        "azure.identity",
        "opencensus",
        "opentelemetry",
        "applicationinsights",
    }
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
