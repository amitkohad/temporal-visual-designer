"""Fake provider conformance bindings for F10-A04.

Assembles Protocol-satisfying synthetic adapters into a single binding bundle
used by fixture-driven acceptance. Domain contracts never import cloud SDKs.
"""

from __future__ import annotations

import ast
from dataclasses import dataclass
from pathlib import Path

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
    AdmissionPolicy,
    DiagnosticsPort,
    DrainController,
    PlacementResolver,
    PlacementTarget,
    ReadinessReporter,
)

_MODULE_ROOT = Path(__file__).resolve().parents[1]
_FORBIDDEN_IMPORT_ROOTS = frozenset(
    {
        "azure",
        "boto3",
        "botocore",
        "google",
        "opencensus",
        "opentelemetry",
        "applicationinsights",
    }
)


@dataclass(frozen=True, slots=True)
class FakeProviderBindings:
    """Bound synthetic adapters satisfying frozen F10 Protocols."""

    placement: PlacementResolver
    admission: AdmissionPolicy
    readiness: ReadinessReporter
    drain: DrainController
    diagnostics: DiagnosticsPort | None
    service: OperationsPortabilityService

    def register_scope(self, target: PlacementTarget, *, max_concurrent: int) -> None:
        self.service.register_scope(target, max_concurrent=max_concurrent)


def bind_fake_providers(*, with_diagnostics: bool = True) -> FakeProviderBindings:
    """Wire in-memory fake providers; optionally attach MemoryDiagnostics."""
    placement = FakePlacementResolver()
    admission = FakeAdmissionPolicy()
    lifecycle = FakeLifecycle(placement, admission)
    diagnostics: DiagnosticsPort | None = MemoryDiagnostics() if with_diagnostics else None
    assert_placement_resolver(placement)
    assert_admission_policy(admission)
    assert_readiness_reporter(lifecycle)
    assert_drain_controller(lifecycle)
    if diagnostics is not None:
        assert_diagnostics_port(diagnostics)
    service = OperationsPortabilityService(
        placement=placement,
        admission=admission,
        diagnostics=diagnostics,
    )
    return FakeProviderBindings(
        placement=placement,
        admission=admission,
        readiness=lifecycle,
        drain=lifecycle,
        diagnostics=diagnostics,
        service=service,
    )


def assert_no_cloud_sdk_imports(package_root: Path | None = None) -> None:
    """Fail if operations_portability sources import forbidden cloud SDKs."""
    root = package_root or _MODULE_ROOT
    for path in sorted(root.rglob("*.py")):
        if "__pycache__" in path.parts:
            continue
        tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                names = {alias.name.split(".")[0] for alias in node.names}
            elif isinstance(node, ast.ImportFrom) and node.module:
                names = {node.module.split(".")[0]}
            else:
                continue
            hit = names & _FORBIDDEN_IMPORT_ROOTS
            if hit:
                raise AssertionError(f"{path.relative_to(root)} imports {sorted(hit)}")


__all__ = [
    "FakeProviderBindings",
    "assert_no_cloud_sdk_imports",
    "bind_fake_providers",
]
