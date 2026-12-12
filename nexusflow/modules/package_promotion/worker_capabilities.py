"""Local/fake WorkerCapabilityPort adapters (ADR 0080 / F09-T02b).

Declares whether a scope can host a release's required capabilities/runtime.
Does not execute activities or resolve secrets.
"""

from __future__ import annotations

from nexusflow.contracts.graph import GRAPH_RUNTIME_VERSION, PROOF_RUNTIME_VERSION, RUNTIME_VERSIONS
from nexusflow.contracts.models import Scope
from nexusflow.modules.package_promotion.binding_types import WorkerCapabilityPort
from nexusflow.modules.package_promotion.types import ActivationError

_KNOWN_RUNTIMES = frozenset(RUNTIME_VERSIONS)


class StaticWorkerCapabilities:
    """Capability discovery from an explicit host allow-list (local/fake)."""

    def __init__(
        self,
        *,
        capabilities: frozenset[str] | set[str] | tuple[str, ...] = (),
        runtimes: frozenset[str] | set[str] | tuple[str, ...] = (
            PROOF_RUNTIME_VERSION,
            GRAPH_RUNTIME_VERSION,
        ),
    ) -> None:
        allowed_runtimes = frozenset(runtimes)
        if not allowed_runtimes or not allowed_runtimes <= _KNOWN_RUNTIMES:
            raise ValueError("Unsupported worker runtime allow-list")
        allowed = frozenset(capabilities)
        if any(not isinstance(item, str) or not item or len(item) > 256 for item in allowed):
            raise ValueError("Invalid capability identifiers")
        self.capabilities = allowed
        self.runtimes = allowed_runtimes

    def supports(
        self,
        scope: Scope,
        project_id: str,
        runtime_version: str,
        required_capabilities: tuple[str, ...],
    ) -> bool:
        if type(scope) is not Scope:
            raise ActivationError("invalid_request", "Capability scope is invalid")
        if not isinstance(project_id, str) or not project_id or len(project_id) > 128:
            raise ActivationError("invalid_request", "Capability project is invalid")
        if runtime_version not in self.runtimes:
            return False
        if not isinstance(required_capabilities, tuple):
            raise ActivationError("invalid_request", "Capability requirements are invalid")
        if any(
            not isinstance(item, str) or not item or len(item) > 256
            for item in required_capabilities
        ):
            raise ActivationError("invalid_request", "Capability requirements are invalid")
        return frozenset(required_capabilities) <= self.capabilities


def assert_worker_capability_port(port: object) -> WorkerCapabilityPort:
    if not isinstance(port, WorkerCapabilityPort):
        raise TypeError("Object does not implement WorkerCapabilityPort")
    return port
