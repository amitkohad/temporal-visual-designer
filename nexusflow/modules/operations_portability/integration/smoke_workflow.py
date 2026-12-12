"""Minimal placement smoke workflow (sandbox-safe: Temporal-only imports)."""

from __future__ import annotations

from temporalio import workflow


@workflow.defn(name="nexusflow.ops.placement_smoke")
class PlacementSmokeWorkflow:
    """Trivial workflow proving a disposable worker can serve a placed queue."""

    @workflow.run
    async def run(self, token: str) -> str:
        return f"placed:{token}"


__all__ = ["PlacementSmokeWorkflow"]
