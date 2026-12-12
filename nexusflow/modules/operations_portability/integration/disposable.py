"""Disposable Temporal harness for F10-T05 (no live cloud infra)."""

from __future__ import annotations

import os
import shutil
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from dataclasses import dataclass
from datetime import timedelta

from temporalio.client import Client
from temporalio.testing import WorkflowEnvironment
from temporalio.worker import Worker

from nexusflow.modules.operations_portability.integration.smoke_workflow import (
    PlacementSmokeWorkflow,
)
from nexusflow.modules.operations_portability.types import PlacementTarget


@dataclass(frozen=True, slots=True)
class DisposableRuntime:
    """Local Temporal env bound to a trusted placement target."""

    env: WorkflowEnvironment
    client: Client
    placement: PlacementTarget

    @property
    def task_queue(self) -> str:
        return self.placement.task_queue


@asynccontextmanager
async def open_disposable_runtime(
    placement: PlacementTarget,
) -> AsyncIterator[DisposableRuntime]:
    """Start an ephemeral Temporal server and expose a client for the placement."""
    executable = os.environ.get("NEXUSFLOW_TEMPORAL_CLI") or shutil.which("temporal")
    async with await WorkflowEnvironment.start_local(
        dev_server_existing_path=executable,
        ui=False,
    ) as env:
        yield DisposableRuntime(env=env, client=env.client, placement=placement)


@asynccontextmanager
async def placement_worker(runtime: DisposableRuntime) -> AsyncIterator[Worker]:
    """Worker listening on the trusted placement task queue."""
    async with Worker(
        runtime.client,
        task_queue=runtime.task_queue,
        workflows=[PlacementSmokeWorkflow],
    ) as worker:
        yield worker


async def execute_placement_smoke(runtime: DisposableRuntime, *, token: str) -> str:
    """Execute the smoke workflow on the placement queue."""
    return await runtime.client.execute_workflow(
        PlacementSmokeWorkflow.run,
        token,
        id=f"ops-smoke-{token}",
        task_queue=runtime.task_queue,
        execution_timeout=timedelta(seconds=30),
    )


__all__ = [
    "DisposableRuntime",
    "PlacementSmokeWorkflow",
    "execute_placement_smoke",
    "open_disposable_runtime",
    "placement_worker",
]
