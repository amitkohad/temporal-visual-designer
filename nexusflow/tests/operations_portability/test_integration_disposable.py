"""F10-T05 disposable Temporal integration (F10-A01–A05 + worker restart).

Requires Temporal CLI via ``NEXUSFLOW_TEMPORAL_CLI`` or ``temporal`` on PATH.
Marked ``integration`` so default pytest (``not integration``) stays green.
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
from nexusflow.modules.operations_portability.types import (
    OperationsError,
    PlacementOverride,
    PlacementTarget,
)

pytestmark = [pytest.mark.integration, pytest.mark.asyncio]


def _require_temporal_cli() -> None:
    if not (os.environ.get("NEXUSFLOW_TEMPORAL_CLI") or shutil.which("temporal")):
        pytest.skip("Install Temporal CLI or set NEXUSFLOW_TEMPORAL_CLI")


def _target(org: str, env: str, *, generation: int = 1) -> PlacementTarget:
    scope = Scope(organization_id=org, environment_id=env)
    suffix = f"{org}-{env}"
    return PlacementTarget(
        scope=scope,
        temporal_namespace=suffix,
        task_queue=f"{suffix}-q",
        worker_pool=f"pool-{org}",
        placement_generation=generation,
    )


async def test_disposable_runtime_a01_through_a05_and_worker_restart() -> None:
    """Assemble fakes, exercise A01–A05, run smoke on placed queue, restart worker."""
    _require_temporal_cli()
    assembled = assemble_operations_integration()
    acme = _target("acme", "dev")
    globex = _target("globex", "dev")
    assembled.register_scope(acme, max_concurrent=1)
    assembled.register_scope(globex, max_concurrent=1)
    service = assembled.service

    # Prerequisites: fake identity/registry/task available for the scope.
    assert assembled.identity.principal_for(acme.scope)
    assert assembled.registry.list_capabilities(acme.scope)
    assert assembled.tasks.open_task_count(acme.scope) == 0

    # A01 — trusted resolve; hostile override rejected.
    with pytest.raises(OperationsError) as forbidden:
        service.resolve_placement(
            acme.scope, override=PlacementOverride(task_queue="hijacked")
        )
    assert forbidden.value.code == "forbidden"
    trusted = service.resolve_placement(acme.scope)
    assert trusted == acme

    # A02 — independent budgets across orgs.
    pinned = service.admit(acme.scope, work_id="run-1", release_id="rel-1")
    assert pinned.placement == acme
    assert service.try_admit(acme.scope, work_id="run-2").code == "rejected_budget"
    assert service.admit(globex.scope, work_id="g1", release_id="rel-1").work_id == "g1"

    # Disposable Temporal on the trusted placement queue (no cloud).
    async with open_disposable_runtime(trusted) as runtime:
        assert runtime.task_queue == acme.task_queue

        async with placement_worker(runtime):
            result = await execute_placement_smoke(runtime, token="wave1")
            assert result == "placed:wave1"

        # A03 — drain / restart preserves unfinished pin; worker can restart.
        draining = service.begin_drain(acme.scope)
        assert draining.phase == "draining"
        assert "run-1" in draining.accepted_work_ids
        assert service.try_admit(acme.scope, work_id="run-3").code == "rejected_draining"
        restarted = service.complete_restart(acme.scope)
        assert restarted.phase == "accepting"
        assert service.resume(acme.scope, "run-1") == pinned

        async with placement_worker(runtime):
            result = await execute_placement_smoke(runtime, token="wave2")
            assert result == "placed:wave2"

        # A04 — diagnostics present, redacted, no cloud SDK path.
        assert assembled.bindings.diagnostics is not None
        events = assembled.bindings.diagnostics.events()
        assert any(event.work_id == "run-1" for event in events)
        assert all("secret" not in event.detail.lower() for event in events)

        # A05 — placement change does not silently migrate pinned work.
        replacement = PlacementTarget(
            scope=acme.scope,
            temporal_namespace=acme.temporal_namespace,
            task_queue="acme-dev-q-b",
            worker_pool=acme.worker_pool,
            placement_generation=2,
        )
        service.replace_placement_for_new_work(replacement)
        assert service.resume(acme.scope, "run-1").placement == acme
        with pytest.raises(OperationsError) as migrate:
            service.diagnose_migration(acme.scope, "run-1")
        assert migrate.value.code == "incompatible_dependency"
        # New work still resolves to the replacement generation.
        assert service.resolve_placement(acme.scope) == replacement
