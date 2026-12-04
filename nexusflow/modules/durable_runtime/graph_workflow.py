"""Deterministic `graph.v1` interpreter workflow (RT-T02a, ADR 0073).

Executes the closed MVP node set: start, built-in HTTP mock activity, decision, one fork/join
level with managed approvals inside branches, approval and end. The Temporal input is the
canonical `GraphPlan` JSON string. Debug gates belong to DB-T02o; a debug plan is rejected
here (fail closed) and the debug handlers refuse with a typed conflict.
"""

import asyncio
import json
from dataclasses import dataclass
from datetime import timedelta

from pydantic import JsonValue
from temporalio import workflow
from temporalio.common import RetryPolicy
from temporalio.exceptions import ActivityError, ApplicationError

from nexusflow.modules.durable_runtime.types import (
    ActivityCall,
    CommandReceipt,
    DebugBreakpointCommand,
    DebugBreakpointState,
    DebugCommand,
    DebugEventBatch,
    DebugEventQuery,
    DebugReconnectState,
    DebugStepOutput,
    ReleaseBinding,
    Snapshot,
    TaskCompletionCommand,
    TaskCreationCall,
)

with workflow.unsafe.imports_passed_through():
    from nexusflow.contracts.graph import (
        GRAPH_HTTP_ACTIVITY_TYPE,
        GRAPH_PROGRESS_QUERY,
        GRAPH_RUNTIME_VERSION,
        GRAPH_TASK_CREATION_ACTIVITY_TYPE,
        WORKFLOW_TYPES,
        GraphPlan,
        GraphStep,
        HttpNodeOutput,
    )
    from nexusflow.modules.durable_runtime.graph_decisions import route_decision
    from nexusflow.modules.durable_runtime.graph_progress import (
        PROGRESS_MEMO_KEY,
        ProgressTracker,
    )
    from nexusflow.modules.durable_runtime.graph_types import GraphExecutionResult

TRACE_QUERY = "transition_trace"
_TASK_ID_CHARS = frozenset("_.-")


@dataclass
class _Approval:
    task_id: str
    approved: bool | None = None


def _canonical(value: object) -> str:
    return json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False)


def _refuse(message: str) -> ApplicationError:
    return ApplicationError(message, type="Conflict")


@workflow.defn(name=WORKFLOW_TYPES[GRAPH_RUNTIME_VERSION])
class GraphWorkflow:
    def __init__(self) -> None:
        self.plan: GraphPlan | None = None
        self.tracker: ProgressTracker | None = None
        self.steps: dict[str, GraphStep] = {}
        self.workflow_input: dict[str, JsonValue] = {}
        self.binding: ReleaseBinding | None = None
        self.revision = 0
        self.completed: list[str] = []
        self.activity_outputs: dict[str, str] = {}
        self.status_codes: dict[str, int] = {}
        self.approval_outcomes: dict[str, str] = {}
        self.decisions: dict[str, str] = {}
        self.approvals: dict[str, _Approval] = {}
        self.task_receipts: dict[str, tuple[TaskCompletionCommand, CommandReceipt]] = {}

    @workflow.run
    async def run(self, plan_json: str) -> GraphExecutionResult:
        plan = self._accept_plan(plan_json)
        tracker = ProgressTracker(plan, workflow.info().workflow_id)
        self.plan, self.tracker = plan, tracker
        self.steps = {step.node_id: step for step in plan.steps}
        self.workflow_input = json.loads(plan.input_json)
        self.binding = ReleaseBinding(
            plan.binding.organization_id,
            plan.binding.environment_id,
            plan.binding.release_id,
            plan.binding.release_digest,
            plan.binding.configuration_revision,
            plan.binding.runtime_version,
        )
        try:
            await self._walk(plan.start_node_id)
            tracker.finish("completed")
            self._store_progress()
            return GraphExecutionResult(
                self.binding,
                plan.definition_digest,
                tuple(self.completed),
                dict(self.activity_outputs),
                dict(self.decisions),
                tracker.progress_json(),
            )
        except asyncio.CancelledError:
            tracker.finish("cancelled")
            self._store_progress()
            raise
        except Exception:
            tracker.finish("failed")
            self._store_progress()
            raise

    @staticmethod
    def _accept_plan(plan_json: str) -> GraphPlan:
        try:
            plan = GraphPlan.model_validate_json(plan_json)
        except ValueError:
            raise ApplicationError("Unsupported execution plan", non_retryable=True) from None
        if plan.debug:
            raise ApplicationError("graph.v1 debug execution is unavailable", non_retryable=True)
        return plan

    def _store_progress(self) -> None:
        assert self.tracker is not None
        workflow.upsert_memo({PROGRESS_MEMO_KEY: self.tracker.progress_json()})

    def _done(self, node_id: str, route_port: str | None = None) -> None:
        assert self.tracker is not None
        self.tracker.completed(node_id, route_port)
        self.completed.append(node_id)

    def _next(self, node_id: str, port: str = "out") -> str:
        assert self.tracker is not None
        return self.tracker.topology.target(node_id, port)

    async def _walk(self, node_id: str) -> None:
        assert self.tracker is not None
        tracker = self.tracker
        current = node_id
        while True:
            step = self.steps[current]
            if step.kind == "start":
                tracker.running(current)
                self._done(current)
                current = self._next(current)
            elif step.kind == "activity":
                await self._http(step)
                current = self._next(current)
            elif step.kind == "approval":
                await self._approval(step)
                current = self._next(current)
            elif step.kind == "decision":
                current = self._decide(step)
            elif step.kind == "parallel":
                current = await self._fork(step)
            elif step.kind == "end":
                tracker.running(current)
                self._done(current)
                return
            else:
                raise ApplicationError("Unsupported step", non_retryable=True)

    def _decide(self, step: GraphStep) -> str:
        assert self.tracker is not None and step.decision is not None
        self.tracker.running(step.node_id)
        port, _ = route_decision(
            step.decision, self.workflow_input, self.status_codes, self.approval_outcomes
        )
        self.decisions[step.node_id] = port
        self._done(step.node_id, port)
        self.tracker.skip_untaken(step.node_id, port)
        return self._next(step.node_id, port)

    async def _fork(self, step: GraphStep) -> str:
        assert self.tracker is not None and step.fork is not None
        self.tracker.running(step.node_id)
        self._done(step.node_id)
        join_id = step.fork.join_node_id
        tasks = [
            asyncio.ensure_future(self._branch(branch.entry_node_id, join_id))
            for branch in step.fork.branches
        ]
        try:
            await workflow.wait(tasks, return_when=asyncio.FIRST_EXCEPTION)
            for task in tasks:
                if task.done() and not task.cancelled() and task.exception() is not None:
                    raise task.exception()  # type: ignore[misc]
        except (Exception, asyncio.CancelledError):
            for task in tasks:
                task.cancel()
            await asyncio.gather(*tasks, return_exceptions=True)
            raise
        self.tracker.running(join_id)
        self._done(join_id)
        return self._next(join_id)

    async def _branch(self, entry_node_id: str, join_id: str) -> None:
        current = entry_node_id
        while current != join_id:
            step = self.steps[current]
            if step.kind == "activity":
                await self._http(step)
            elif step.kind == "approval":
                await self._approval(step)
            else:
                raise ApplicationError("Unsupported branch step", non_retryable=True)
            current = self._next(current)

    async def _http(self, step: GraphStep) -> None:
        assert self.tracker is not None and self.plan is not None and self.binding is not None
        assert step.http is not None and step.activity_ref is not None
        tracker, node_id = self.tracker, step.node_id
        tracker.running(node_id)
        call = ActivityCall(
            binding=self.binding,
            node_id=node_id,
            operation_id=f"{workflow.info().workflow_id}:{node_id}",
            activity_id=step.activity_ref.activity_id,
            activity_version=step.activity_ref.version,
            artifact_digest=step.activity_ref.artifact_digest,
            input_json=_canonical(step.http.model_dump(mode="json")),
            workflow_input_json=self.plan.input_json,
        )
        try:
            output = await workflow.execute_activity(
                GRAPH_HTTP_ACTIVITY_TYPE,
                call,
                result_type=str,
                activity_id=node_id,
                start_to_close_timeout=timedelta(seconds=step.timeout_seconds),
                retry_policy=RetryPolicy(maximum_attempts=step.maximum_attempts),
            )
            result = HttpNodeOutput.model_validate_json(output)
        except ActivityError as error:
            cause = error.cause
            code = (
                cause.type.rpartition(".")[2]
                if isinstance(cause, ApplicationError) and cause.type
                else "failed"
            )
            tracker.external("http_failed", node_id, code=code)
            tracker.failed(node_id)
            raise
        except ValueError:
            tracker.external("http_failed", node_id, code="invalid_provider_result")
            tracker.failed(node_id)
            raise ApplicationError("Invalid HTTP activity result", non_retryable=True) from None
        self.activity_outputs[node_id] = output
        self.status_codes[node_id] = result.status_code
        self._done(node_id)

    async def _approval(self, step: GraphStep) -> None:
        assert self.tracker is not None and self.plan is not None and self.binding is not None
        assert step.approval is not None
        tracker, node_id = self.tracker, step.node_id
        tracker.running(node_id)
        try:
            task_id = await workflow.execute_activity(
                GRAPH_TASK_CREATION_ACTIVITY_TYPE,
                TaskCreationCall(
                    binding=self.binding,
                    execution_id=workflow.info().workflow_id,
                    temporal_run_id=workflow.info().run_id,
                    node_invocation_id=node_id,
                    definition_digest=self.plan.definition_digest,
                    approval_json=step.approval.task_approval_json,
                ),
                result_type=str,
                activity_id=f"task-{node_id}",
                start_to_close_timeout=timedelta(seconds=30),
                retry_policy=RetryPolicy(maximum_attempts=3),
            )
            if (
                not task_id
                or len(task_id) > 128
                or any(not (c.isascii() and (c.isalnum() or c in _TASK_ID_CHARS)) for c in task_id)
            ):
                raise ApplicationError("Invalid created task ID", non_retryable=True)
        except Exception:
            tracker.failed(node_id)
            raise
        wait = self.approvals[node_id] = _Approval(task_id)
        tracker.waiting_approval(node_id)
        await workflow.wait_condition(lambda: wait.approved is not None)
        outcome = "approved" if wait.approved else "rejected"
        self.approval_outcomes[node_id] = outcome
        if wait.approved or step.approval.on_reject == "continue":
            self._done(node_id)
            return
        tracker.failed(node_id)
        raise ApplicationError("Approval rejected", type="ApprovalRejected", non_retryable=True)

    def _validate_task_completion(self, command: TaskCompletionCommand) -> CommandReceipt | None:
        plan = self.plan
        info = workflow.info()
        if (
            plan is None
            or (command.organization_id, command.environment_id)
            != (plan.binding.organization_id, plan.binding.environment_id)
            or command.workflow_id != info.workflow_id
            or command.temporal_run_id != info.run_id
            or command.definition_digest != plan.definition_digest
            or command.definition_revision != plan.binding.release_id
            or command.outcome not in {"approved", "rejected"}
            or not command.completion_id
            or not command.task_id
            or type(command.task_revision) is not int
            or command.task_revision < 2
        ):
            raise _refuse("Task completion binding is invalid")
        previous = self.task_receipts.get(command.completion_id)
        if previous is not None:
            if previous[0] != command:
                raise _refuse("Completion ID reused with different content")
            return previous[1]
        wait = self.approvals.get(command.node_invocation_id)
        if (
            len(self.task_receipts) >= 100
            or wait is None
            or wait.approved is not None
            or command.task_id != wait.task_id
        ):
            raise _refuse("Task completion does not match a waiting approval")
        return None

    @workflow.update
    def complete_task(self, command: TaskCompletionCommand) -> CommandReceipt:
        previous = self._validate_task_completion(command)
        if previous is not None:
            return previous
        assert self.tracker is not None
        self.approvals[command.node_invocation_id].approved = command.outcome == "approved"
        self.tracker.external(
            "approval_decided", command.node_invocation_id, outcome=command.outcome
        )
        self.revision += 1
        receipt = CommandReceipt(command.completion_id, self.revision)
        self.task_receipts[command.completion_id] = (command, receipt)
        return receipt

    @complete_task.validator
    def validate_complete_task(self, command: TaskCompletionCommand) -> None:
        # Reject before acceptance so an early delivery cannot poison its stable update ID.
        self._validate_task_completion(command)

    @workflow.update
    def control(self, command: DebugCommand) -> CommandReceipt:
        raise _refuse("graph.v1 debug control is unavailable")

    @control.validator
    def validate_control(self, command: DebugCommand) -> None:
        raise _refuse("graph.v1 debug control is unavailable")

    @workflow.update
    def replace_breakpoints(self, command: DebugBreakpointCommand) -> CommandReceipt:
        raise _refuse("graph.v1 debug breakpoints are unavailable")

    @replace_breakpoints.validator
    def validate_replace_breakpoints(self, command: DebugBreakpointCommand) -> None:
        raise _refuse("graph.v1 debug breakpoints are unavailable")

    @workflow.query
    def debug_reconnect(self) -> DebugReconnectState:
        raise _refuse("Debug reconnect is unavailable")

    @workflow.query
    def debug_events(self, query: DebugEventQuery) -> DebugEventBatch:
        raise _refuse("Debug events are unavailable")

    @workflow.query
    def debug_breakpoints(self) -> DebugBreakpointState:
        raise _refuse("Debug breakpoints are unavailable")

    @workflow.query
    def step_output(self, node_id: str) -> DebugStepOutput:
        raise _refuse("Debug step output is unavailable")

    @workflow.query(name=GRAPH_PROGRESS_QUERY)
    def node_progress(self) -> str:
        if self.tracker is None:
            raise _refuse("Progress is unavailable")
        return self.tracker.progress_json()

    @workflow.query(name=TRACE_QUERY)
    def transition_trace(self) -> str:
        if self.tracker is None:
            raise _refuse("Progress is unavailable")
        return _canonical(self.tracker.trace)

    @workflow.query
    def snapshot(self) -> Snapshot:
        plan, tracker = self.plan, self.tracker
        live = (
            sorted(
                node_id
                for node_id, node in tracker.nodes.items()
                if node.state in {"running", "waiting_approval"}
            )
            if tracker is not None
            else []
        )
        return Snapshot(
            release_id=plan.binding.release_id if plan else "",
            definition_digest=plan.definition_digest if plan else "",
            runtime_version=plan.binding.runtime_version if plan else "",
            node_id=live[0] if live else (self.completed[-1] if self.completed else ""),
            state=tracker.effective_run_state if tracker is not None else "starting",
            revision=self.revision,
            completed_nodes=tuple(self.completed),
        )
