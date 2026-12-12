"""F10-T05 provider-port assembly with disposable Temporal + fakes.

No live Azure/cloud infrastructure. Disposable runtime uses Temporal's
`WorkflowEnvironment.start_local` (dev CLI on PATH).

Imports are lazy so Temporal sandbox validation of ``smoke_workflow`` does not
pull assembly/adapters (pathlib.resolve restricted in the sandbox).
"""

from __future__ import annotations

from typing import Any

__all__ = [
    "AssembledOperations",
    "FakeIdentityPort",
    "FakeRegistryPort",
    "FakeTaskPort",
    "assemble_operations_integration",
]


def __getattr__(name: str) -> Any:
    if name in {
        "AssembledOperations",
        "FakeIdentityPort",
        "FakeRegistryPort",
        "FakeTaskPort",
        "assemble_operations_integration",
    }:
        from nexusflow.modules.operations_portability.integration import assembly

        return getattr(assembly, name)
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")
