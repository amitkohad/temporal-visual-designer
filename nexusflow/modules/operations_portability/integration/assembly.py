"""Assemble F10 provider ports with fake identity/registry/task dependencies.

Disposable Temporal wiring lives in ``disposable.py`` (integration-marked tests).
"""

from __future__ import annotations

from dataclasses import dataclass

from nexusflow.contracts.models import Scope
from nexusflow.modules.operations_portability.adapters import (
    FakeProviderBindings,
    bind_fake_providers,
)
from nexusflow.modules.operations_portability.service import OperationsPortabilityService
from nexusflow.modules.operations_portability.types import PlacementTarget


@dataclass(frozen=True, slots=True)
class FakeIdentityPort:
    """Minimal identity stub consumed by F10 integration assembly (not Entra)."""

    principal_id: str = "local-demo-user"

    def principal_for(self, scope: Scope) -> str:
        if type(scope) is not Scope:
            raise TypeError("scope must be a Scope")
        return self.principal_id


@dataclass(frozen=True, slots=True)
class FakeRegistryPort:
    """Minimal activity/registry stub; no cloud artifact store."""

    def list_capabilities(self, scope: Scope) -> tuple[str, ...]:
        if type(scope) is not Scope:
            raise TypeError("scope must be a Scope")
        return ("proof.dispatch",)


@dataclass(frozen=True, slots=True)
class FakeTaskPort:
    """Minimal task-provider stub for assembly prerequisites."""

    def open_task_count(self, scope: Scope) -> int:
        if type(scope) is not Scope:
            raise TypeError("scope must be a Scope")
        return 0


@dataclass(frozen=True, slots=True)
class AssembledOperations:
    """Composed F10 ports ready for disposable-runtime acceptance."""

    bindings: FakeProviderBindings
    identity: FakeIdentityPort
    registry: FakeRegistryPort
    tasks: FakeTaskPort

    @property
    def service(self) -> OperationsPortabilityService:
        return self.bindings.service

    def register_scope(self, target: PlacementTarget, *, max_concurrent: int) -> None:
        self.bindings.register_scope(target, max_concurrent=max_concurrent)


def assemble_operations_integration(
    *,
    with_diagnostics: bool = True,
    identity: FakeIdentityPort | None = None,
    registry: FakeRegistryPort | None = None,
    tasks: FakeTaskPort | None = None,
) -> AssembledOperations:
    """Wire fake ops providers with fake identity/registry/task prerequisites."""
    return AssembledOperations(
        bindings=bind_fake_providers(with_diagnostics=with_diagnostics),
        identity=identity or FakeIdentityPort(),
        registry=registry or FakeRegistryPort(),
        tasks=tasks or FakeTaskPort(),
    )


__all__ = [
    "AssembledOperations",
    "FakeIdentityPort",
    "FakeRegistryPort",
    "FakeTaskPort",
    "assemble_operations_integration",
]
