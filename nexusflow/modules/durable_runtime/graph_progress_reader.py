"""Read the payload-free progress of one pinned `graph.v1` run (RT-T03r).

Open runs answer the `node_progress` workflow query. Closed runs are read from the terminal
progress the workflow stored in its memo, so no worker is required. Callers authorize the
request and resolve the pinned plan first; this module performs no authorization.
"""

from datetime import timedelta
from typing import Any

from temporalio.client import Client, WorkflowExecutionStatus
from temporalio.service import RPCError

from nexusflow.contracts.graph import GRAPH_PROGRESS_QUERY, ExecutionProgress, GraphPlan
from nexusflow.modules.durable_runtime.graph_progress import (
    PROGRESS_MEMO_KEY,
    pending_progress,
    unreadable_progress,
)


class ProgressUnavailable(Exception):
    """The run is open and its worker did not answer, or the stored projection is invalid."""


def check_progress(progress: ExecutionProgress, plan: GraphPlan, execution_id: str) -> None:
    if (
        progress.execution_id != execution_id
        or progress.release_id != plan.binding.release_id
        or progress.definition_digest != plan.definition_digest
        or tuple(node.node_id for node in progress.nodes)
        != tuple(step.node_id for step in plan.steps)
    ):
        raise ProgressUnavailable("Progress does not match the pinned execution")


class GraphProgressReader:
    def __init__(self, client: Client, *, rpc_timeout: timedelta = timedelta(seconds=10)) -> None:
        if rpc_timeout <= timedelta(0):
            raise ValueError("A positive RPC timeout is required")
        self.client = client
        self.rpc_timeout = rpc_timeout

    async def read(
        self,
        plan: GraphPlan,
        execution_id: str,
        run_id: str | None,
        *,
        dispatched: bool = True,
    ) -> ExecutionProgress:
        if not dispatched or run_id is None:
            return pending_progress(plan, execution_id)
        handle = self.client.get_workflow_handle(execution_id, run_id=run_id)
        try:
            description = await handle.describe(rpc_timeout=self.rpc_timeout)
            status = description.status
            encoded: Any
            if status == WorkflowExecutionStatus.RUNNING:
                encoded = await handle.query(
                    GRAPH_PROGRESS_QUERY, result_type=str, rpc_timeout=self.rpc_timeout
                )
            else:
                memo = await description.memo()
                encoded = (
                    await description.memo_value(PROGRESS_MEMO_KEY, type_hint=str)
                    if PROGRESS_MEMO_KEY in memo
                    else None
                )
        except Exception as error:
            if isinstance(error, RPCError | TimeoutError | OSError):
                raise ProgressUnavailable("Progress is temporarily unavailable") from error
            raise ProgressUnavailable("Progress is unavailable") from error
        if encoded is None:
            ended = status in {WorkflowExecutionStatus.CANCELED, WorkflowExecutionStatus.TERMINATED}
            return unreadable_progress(plan, execution_id, "cancelled" if ended else "failed")
        if not isinstance(encoded, str):
            raise ProgressUnavailable("Progress is invalid")
        try:
            progress = ExecutionProgress.model_validate_json(encoded)
        except ValueError as error:
            raise ProgressUnavailable("Progress is invalid") from error
        check_progress(progress, plan, execution_id)
        return progress
