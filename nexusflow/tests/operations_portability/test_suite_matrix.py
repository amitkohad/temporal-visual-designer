"""F10-T04 suite matrix: F10-A01–A05 index + sizing worksheet unresolved gate."""

from __future__ import annotations

import re
from pathlib import Path

import pytest

from nexusflow.contracts.models import Scope
from nexusflow.modules.operations_portability.adapters import bind_fake_providers
from nexusflow.modules.operations_portability.types import (
    OperationsError,
    PlacementOverride,
    PlacementTarget,
)

OWNERSHIP_TESTS = (
    Path(__file__).resolve().parents[2] / "modules" / "10-operations-portability" / "tests"
)
SIZING_WORKSHEET = OWNERSHIP_TESTS / "sizing-worksheet.md"
SUITE_ROOT = Path(__file__).resolve().parent

REQUIRED_SUITES = (
    "test_contracts.py",
    "test_fake_port.py",
    "test_backend.py",
    "test_diagnostics.py",
    "test_adapters.py",
    "test_suite_matrix.py",
    "test_integration_assembly.py",
    "test_integration_disposable.py",
    "test_verification_record.py",
)


def _target(org: str, env: str) -> PlacementTarget:
    scope = Scope(organization_id=org, environment_id=env)
    suffix = f"{org}-{env}"
    return PlacementTarget(
        scope=scope,
        temporal_namespace=suffix,
        task_queue=f"{suffix}-q",
        worker_pool=f"pool-{org}",
        placement_generation=1,
    )


def test_ownership_tests_path_lists_required_suites() -> None:
    readme = (OWNERSHIP_TESTS / "README.md").read_text(encoding="utf-8")
    for name in REQUIRED_SUITES:
        assert name in readme
        assert (SUITE_ROOT / name).is_file()
    assert SIZING_WORKSHEET.is_file()


def test_sizing_worksheet_marks_production_targets_unresolved() -> None:
    text = SIZING_WORKSHEET.read_text(encoding="utf-8")
    assert "Unresolved production targets" in text
    assert re.search(r"(?i)do\s+\*?\*?not\*?\*?\s+invent", text)
    assert re.search(r"(?i)unresolved", text)
    # No invented numeric SLOs presented as commitments.
    lowered = text.lower()
    for banned in (
        "99.9% availability committed",
        "rto =",
        "rpo =",
        "commits to 1000 starts/sec",
    ):
        assert banned not in lowered
    unresolved_items = [line for line in text.splitlines() if line.strip().startswith("- [ ]")]
    assert len(unresolved_items) >= 8
    assert any("RTO" in line or "RPO" in line for line in unresolved_items)
    assert any("throughput" in line.lower() for line in unresolved_items)


def test_matrix_a01_through_a05_via_fake_provider_bindings() -> None:
    """Single-process matrix exercising all five acceptance scenarios."""
    bindings = bind_fake_providers()
    acme = _target("acme", "dev")
    globex = _target("globex", "dev")
    bindings.register_scope(acme, max_concurrent=1)
    bindings.register_scope(globex, max_concurrent=1)

    # A01 — hostile override rejected; trusted resolve succeeds.
    with pytest.raises(OperationsError) as forbidden:
        bindings.service.resolve_placement(
            acme.scope, override=PlacementOverride(temporal_namespace="evil")
        )
    assert forbidden.value.code == "forbidden"
    assert bindings.service.resolve_placement(acme.scope) == acme

    # A02 — independent budgets.
    bindings.service.admit(acme.scope, work_id="a1", release_id="r1")
    assert bindings.service.try_admit(acme.scope, work_id="a2").code == "rejected_budget"
    assert bindings.service.admit(globex.scope, work_id="g1", release_id="r1").work_id == "g1"

    # A03 — drain/restart preserves unfinished pin.
    bindings.service.begin_drain(acme.scope)
    assert bindings.service.try_admit(acme.scope, work_id="a3").code == "rejected_draining"
    bindings.service.complete_restart(acme.scope)
    assert bindings.service.resume(acme.scope, "a1").work_id == "a1"

    # A04 — diagnostics correlate without secrets (adapter binding present).
    assert bindings.diagnostics is not None
    events = bindings.diagnostics.events()
    assert any(event.work_id == "a1" for event in events)
    assert all("secret" not in event.detail.lower() for event in events)
    assert bindings.diagnostics.metrics()
    assert all(
        "work_id" not in {key for key, _ in sample.labels}
        for sample in bindings.diagnostics.metrics()
    )

    # A05 — placement change does not silently migrate pinned work.
    replacement = PlacementTarget(
        scope=acme.scope,
        temporal_namespace=acme.temporal_namespace,
        task_queue="acme-dev-q-b",
        worker_pool=acme.worker_pool,
        placement_generation=2,
    )
    bindings.service.replace_placement_for_new_work(replacement)
    assert bindings.service.resume(acme.scope, "a1").placement == acme
    with pytest.raises(OperationsError) as migrate:
        bindings.service.diagnose_migration(acme.scope, "a1")
    assert migrate.value.code == "incompatible_dependency"
