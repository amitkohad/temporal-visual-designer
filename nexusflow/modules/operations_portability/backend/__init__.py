"""Fake-port operations backend surface (F10-T02).

Composes trusted routing, per-scope admission, drain/restart lifecycle, and
optional synthetic diagnostics. No Azure SDK, provisioning, or infra manifests.
"""

from nexusflow.modules.operations_portability.admission import FakeAdmissionPolicy
from nexusflow.modules.operations_portability.diagnostics import MemoryDiagnostics
from nexusflow.modules.operations_portability.lifecycle import FakeLifecycle
from nexusflow.modules.operations_portability.placement import FakePlacementResolver
from nexusflow.modules.operations_portability.service import OperationsPortabilityService

__all__ = [
    "FakeAdmissionPolicy",
    "FakeLifecycle",
    "FakePlacementResolver",
    "MemoryDiagnostics",
    "OperationsPortabilityService",
]
