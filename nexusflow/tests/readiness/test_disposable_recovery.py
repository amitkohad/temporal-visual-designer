"""NF-T017d: disposable Temporal recovery observation (not production sizing).

Requires Temporal CLI via ``NEXUSFLOW_TEMPORAL_CLI`` or ``temporal`` on PATH.
Marked ``integration`` so default pytest stays green.
"""

from __future__ import annotations

import os
import shutil

import pytest

from nexusflow.contracts.models import Scope
from nexusflow.modules.operations_portability.integration.assembly import (
    assemble_operations_integration,
)
from nexusflow.modules.operations_portability.integration.disposable import (
    execute_placement_smoke,
    open_disposable_runtime,
    placement_worker,
)
from nexusflow.modules.operations_portability.types import PlacementTarget

pytestmark = [pytest.mark.integration, pytest.mark.asyncio]


def _require_temporal_cli() -> None:
    if not (os.environ.get("NEXUSFLOW_TEMPORAL_CLI") or shutil.which("temporal")):
        pytest.skip("Install Temporal CLI or set NEXUSFLOW_TEMPORAL_CLI")


def _target() -> PlacementTarget:
    scope = Scope(organization_id="acme", environment_id="dev")
    return PlacementTarget(
        scope=scope,
        temporal_namespace="acme-dev",
        task_queue="acme-dev-readiness-q",
        worker_pool="pool-acme",
        placement_generation=1,
    )


async def test_disposable_drain_restart_preserves_pin_and_worker_serves_queue() -> None:
    """Drain/restart keeps pin; disposable worker serves trusted queue before and after."""
    _require_temporal_cli()
    assembled = assemble_operations_integration()
    target = _target()
    assembled.register_scope(target, max_concurrent=1)
    service = assembled.service
    pinned = service.admit(target.scope, work_id="ready-1", release_id="rel-1")

    async with open_disposable_runtime(target) as runtime:
        async with placement_worker(runtime):
            assert await execute_placement_smoke(runtime, token="before") == "placed:before"

        draining = service.begin_drain(target.scope)
        assert draining.phase == "draining"
        assert "ready-1" in draining.accepted_work_ids
        assert service.try_admit(target.scope, work_id="late").code == "rejected_draining"

        restarted = service.complete_restart(target.scope)
        assert restarted.phase == "accepting"
        assert service.resume(target.scope, "ready-1") == pinned

        async with placement_worker(runtime):
            assert await execute_placement_smoke(runtime, token="after") == "placed:after"
