"""Runtime Protocol conformance helpers for frozen F10 ports."""

from __future__ import annotations

from nexusflow.modules.operations_portability.types import (
    AdmissionPolicy,
    DiagnosticsPort,
    DrainController,
    PlacementResolver,
    ReadinessReporter,
)


def assert_placement_resolver(port: object) -> PlacementResolver:
    if not isinstance(port, PlacementResolver):
        raise TypeError("Adapter does not satisfy PlacementResolver")
    return port


def assert_admission_policy(port: object) -> AdmissionPolicy:
    if not isinstance(port, AdmissionPolicy):
        raise TypeError("Adapter does not satisfy AdmissionPolicy")
    return port


def assert_readiness_reporter(port: object) -> ReadinessReporter:
    if not isinstance(port, ReadinessReporter):
        raise TypeError("Adapter does not satisfy ReadinessReporter")
    return port


def assert_drain_controller(port: object) -> DrainController:
    if not isinstance(port, DrainController):
        raise TypeError("Adapter does not satisfy DrainController")
    return port


def assert_diagnostics_port(port: object) -> DiagnosticsPort:
    if not isinstance(port, DiagnosticsPort):
        raise TypeError("Adapter does not satisfy DiagnosticsPort")
    return port


__all__ = [
    "assert_admission_policy",
    "assert_diagnostics_port",
    "assert_drain_controller",
    "assert_placement_resolver",
    "assert_readiness_reporter",
]
