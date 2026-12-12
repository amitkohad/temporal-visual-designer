"""Deterministic `graph.v1` interpreter workflow (RT-T02a, DB-T02o, ADR 0073).

Executes the closed MVP node set: start, built-in HTTP mock activity, decision, one fork/join
level with managed approvals inside branches, approval and end. The Temporal input is the
canonical `GraphPlan` JSON string. Dev debug plans gate `activity`, `approval` and `decision`
steps behind a serialized frontier (`graph_debug`); non-debug runs never touch debug state.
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
    DebugEventQuery,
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
    from nexusflow.modules.durable_runtime.graph_debug import (
        DEBUG_FRONTIER_QUERY,
        DECISION_ROUTE_QUERY,
        GraphDebugEventBatch,
        GraphDebugReconnectState,
        GraphDebugState,
        GraphDebugStatusState,
        GraphDecisionRoute,
    )
    from nexusflow.modules.durable_runtime.graph_decisions import route_decision
    from nexusflow.modules.durable_runtime.graph_progress import (
        PROGRESS_MEMO_KEY,
        ProgressTracker,
    )
    from nexusflow.modules.durable_runtime.graph_types import GraphExecutionResult

TRACE_QUERY = "transition_trace"
_TASK_ID_CHARS = frozenset("_.-")
_COMMAND_ID_CHARS = frozenset("_.-")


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
        self.decision_rules: dict[str, int | None] = {}
        self.approvals: dict[str, _Approval] = {}
        self.task_receipts: dict[str, tuple[TaskCompletionCommand, CommandReceipt]] = {}
        self.debug: GraphDebugState | None = None
        self.receipts: dict[str, tuple[DebugCommand | DebugBreakpointCommand, CommandReceipt]] = {}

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
            plan.binding.binding_revision_id,
        )
        if plan.debug:
            self.debug = GraphDebugState(plan)
        try:
            await self._walk(plan.start_node_id)
            tracker.finish("completed")
            self._store_progress()
            self._terminal("completed")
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
            self._terminal("cancelled")
            raise
        except Exception:
            tracker.finish("failed")
            self._store_progress()
            self._terminal("failed")
            raise

    @staticmethod
    def _accept_plan(plan_json: str) -> GraphPlan:
        try:
            plan = GraphPlan.model_validate_json(plan_json)
        except ValueError:
            raise ApplicationError("Unsupported execution plan", non_retryable=True) from None
        if plan.debug and plan.binding.environment_id != "dev":
            raise ApplicationError("Debug is restricted to Dev", non_retryable=True)
        return plan

    def _store_progress(self) -> None:
        assert self.tracker is not None
        workflow.upsert_memo({PROGRESS_MEMO_KEY: self.tracker.progress_json()})

    # --- debug bookkeeping (no-ops for non-debug plans) ---------------------------------

    def _event(self, kind: str, node_id: str | None, state: str, port: str | None = None) -> None:
        if self.debug is not None:
            self.debug.record(kind, node_id, state, self.revision, port)

    def _terminal(self, state: str) -> None:
        debug = self.debug
        if debug is not None and not debug.terminal:
            debug.terminal = state
            debug.queue.clear()
            debug.in_flight.clear()
            debug.focus = ""
            self._event(state, None, state)

    def _announce(self) -> None:
        debug = self.debug
        if debug is None or debug.focus or not debug.queue or debug.terminal:
            return
        head = debug.queue[0]
        if head not in debug.announced:
            debug.announced.add(head)
            self._event("paused", head, "paused")

    def _release_focus(self, node_id: str) -> None:
        debug = self.debug
        if debug is not None and debug.focus == node_id:
            debug.focus = ""
            self._announce()

    def _set_live(self, node_id: str, state: str) -> None:
        if self.debug is not None and node_id in self.debug.in_flight:
            self.debug.in_flight[node_id] = state

    async def _gate(self, step: GraphStep) -> None:
        """Hold a gated step until its permit; then it owns the frontier focus."""
        debug = self.debug
        if debug is None:
            return
        node_id = step.node_id
        if debug.cancellation_requested:
            await workflow.wait_condition(lambda: False)
        if node_id in debug.queue or debug.must_pause(node_id):
            debug.enqueue(node_id)
            self._announce()
            try:
                await workflow.wait_condition(lambda: debug.released(node_id))
            finally:
                if node_id in debug.queue:
                    debug.queue.remove(node_id)
                debug.announced.discard(node_id)
            if debug.permit == node_id:
                debug.permit = ""
        debug.focus = node_id
        debug.in_flight[node_id] = "running"

    def _ungate(self, node_id: str) -> None:
        if self.debug is not None:
            self.debug.in_flight.pop(node_id, None)
            self._release_focus(node_id)

    # --- execution ----------------------------------------------------------------------

    def _running(self, node_id: str) -> None:
        assert self.tracker is not None
        self.tracker.running(node_id)
        self._event("step_started", node_id, "running")

    def _done(self, node_id: str, route_port: str | None = None) -> None:
        assert self.tracker is not None
        self.tracker.completed(node_id, route_port)
        self.completed.append(node_id)
        self._event("step_completed", node_id, "running")

    def _next(self, node_id: str, port: str = "out") -> str:
        assert self.tracker is not None
        return self.tracker.topology.target(node_id, port)

    async def _walk(self, node_id: str) -> None:
        current = node_id
        while True:
            step = self.steps[current]
            if step.kind == "start":
                self._running(current)
                self._done(current)
                current = self._next(current)
            elif step.kind in {"activity", "approval"}:
                await self._body(step)
                current = self._next(current)
            elif step.kind == "decision":
                await self._gate(step)
                try:
                    current = self._decide(step)
                finally:
                    self._ungate(step.node_id)
            elif step.kind == "parallel":
                current = await self._fork(step)
            elif step.kind == "end":
                if self.debug is not None and self.debug.cancellation_requested:
                    await workflow.wait_condition(lambda: False)
                self._running(current)
                self._done(current)
                return
            else:
                raise ApplicationError("Unsupported step", non_retryable=True)

    async def _body(self, step: GraphStep) -> None:
        await self._gate(step)
        try:
            if step.kind == "activity":
                await self._http(step)
            else:
                await self._approval(step)
        finally:
            self._ungate(step.node_id)

    def _decide(self, step: GraphStep) -> str:
        assert self.tracker is not None and step.decision is not None
        self._running(step.node_id)
        port, rule_index = route_decision(
            step.decision, self.workflow_input, self.status_codes, self.approval_outcomes
        )
        self.decisions[step.node_id] = port
        self.decision_rules[step.node_id] = rule_index
        self._event("decision_routed", step.node_id, "running", port)
        self._done(step.node_id, port)
        self.tracker.skip_untaken(step.node_id, port)
        return self._next(step.node_id, port)

    async def _fork(self, step: GraphStep) -> str:
        assert self.tracker is not None and step.fork is not None
        self._running(step.node_id)
        self._event("fork_started", step.node_id, "running")
        self._done(step.node_id)
        join_id = step.fork.join_node_id
        debug = self.debug
        if debug is not None:
            # Queue every pausing branch entry before any branch runs, so the first announced
            # head is the lowest node id rather than the first scheduled branch.
            for branch in step.fork.branches:
                if debug.must_pause(branch.entry_node_id):
                    debug.enqueue(branch.entry_node_id)
            self._announce()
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
        self._running(join_id)
        self._event("join_completed", join_id, "running")
        self._done(join_id)
        return self._next(join_id)

    async def _branch(self, entry_node_id: str, join_id: str) -> None:
        current = entry_node_id
        while current != join_id:
            step = self.steps[current]
            if step.kind not in {"activity", "approval"}:
                raise ApplicationError("Unsupported branch step", non_retryable=True)
            await self._body(step)
            current = self._next(current)

    async def _http(self, step: GraphStep) -> None:
        assert self.tracker is not None and self.plan is not None and self.binding is not None
        assert step.http is not None and step.activity_ref is not None
        tracker, node_id = self.tracker, step.node_id
        self._running(node_id)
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
        self._running(node_id)
        self._set_live(node_id, "creating_task")
        self._event("waiting", node_id, "creating_task")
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
        self._set_live(node_id, "waiting_approval")
        self._event("waiting", node_id, "waiting_approval")
        # A branch waiting on a person stays in flight while the next ready node pauses.
        self._release_focus(node_id)
        await workflow.wait_condition(lambda: wait.approved is not None)
        outcome = "approved" if wait.approved else "rejected"
        self.approval_outcomes[node_id] = outcome
        if wait.approved or step.approval.on_reject == "continue":
            self._done(node_id)
            return
        tracker.failed(node_id)
        raise ApplicationError("Approval rejected", type="ApprovalRejected", non_retryable=True)

    # --- human task completion ----------------------------------------------------------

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
        self._event("command_accepted", command.node_invocation_id, self._debug_state())
        return receipt

    @complete_task.validator
    def validate_complete_task(self, command: TaskCompletionCommand) -> None:
        # Reject before acceptance so an early delivery cannot poison its stable update ID.
        self._validate_task_completion(command)

    # --- debug commands -----------------------------------------------------------------

    def _debug_state(self) -> str:
        return self.debug.state(self.tracker is not None) if self.debug is not None else ""

    def _require_debug(self, message: str) -> GraphDebugState:
        plan, debug = self.plan, self.debug
        if plan is None or debug is None or not plan.debug or plan.binding.environment_id != "dev":
            raise _refuse(message)
        return debug

    def _duplicate(self, command: DebugCommand | DebugBreakpointCommand) -> CommandReceipt | None:
        if (
            type(command.command_id) is not str
            or not 1 <= len(command.command_id) <= 128
            or any(
                not (c.isascii() and (c.isalnum() or c in _COMMAND_ID_CHARS))
                for c in command.command_id
            )
            or type(command.expected_revision) is not int
            or not 0 <= command.expected_revision < 2**63
        ):
            raise ApplicationError("Invalid debug command", type="InvalidArgument")
        previous = self.receipts.get(command.command_id)
        if previous is not None:
            if previous[0] != command:
                raise _refuse("Command ID reused with different content")
            return previous[1]
        if len(self.receipts) >= 1000:
            raise ApplicationError("Command limit exceeded", type="InvalidArgument")
        if command.expected_revision != self.revision:
            raise _refuse("Stale command revision")
        return None

    def _accept(self, command: DebugCommand | DebugBreakpointCommand) -> CommandReceipt:
        self.revision += 1
        receipt = CommandReceipt(command.command_id, self.revision)
        self.receipts[command.command_id] = (command, receipt)
        self._event("command_accepted", command.node_id, self._debug_state())
        return receipt

    def _check_control(self, command: DebugCommand) -> CommandReceipt | None:
        debug = self._require_debug("Debug command requires a matching Dev step")
        previous = self._duplicate(command)
        if previous is not None:
            return previous
        if command.node_id != debug.frontier().next_node_id or not command.node_id:
            raise _refuse("Debug command requires a matching Dev step")
        if command.action not in {"step_over", "continue", "cancel"} or debug.permit:
            raise _refuse("Invalid or conflicting debug command")
        if not debug.paused() or debug.cancellation_requested or debug.terminal:
            raise _refuse("Debug command requires a paused Dev step")
        return None

    @workflow.update
    def control(self, command: DebugCommand) -> CommandReceipt:
        previous = self._check_control(command)
        if previous is not None:
            return previous
        debug = self.debug
        assert debug is not None
        if command.action == "cancel":
            # Keep every gate blocked until the exact-run adapter requests Temporal
            # cancellation; managed approval waits are never cancelled here.
            debug.cancellation_requested = True
            return self._accept(command)
        debug.stepping = command.action == "step_over"
        debug.permit = command.node_id
        return self._accept(command)

    @control.validator
    def validate_control(self, command: DebugCommand) -> None:
        self._check_control(command)

    def _check_breakpoints(self, command: DebugBreakpointCommand) -> CommandReceipt | None:
        debug = self._require_debug("Breakpoint change requires a paused Dev step")
        previous = self._duplicate(command)
        if previous is not None:
            return previous
        if (
            not debug.paused()
            or debug.permit
            or debug.cancellation_requested
            or command.node_id != debug.frontier().next_node_id
        ):
            raise _refuse("Breakpoint change requires a paused Dev step")
        targets = command.breakpoints
        if (
            type(targets) is not tuple
            or len(targets) > 100
            or any(type(node) is not str for node in targets)
            or tuple(sorted(set(targets))) != targets
            or any(node not in debug.gated for node in targets)
        ):
            raise _refuse("Invalid breakpoint targets")
        return None

    @workflow.update
    def replace_breakpoints(self, command: DebugBreakpointCommand) -> CommandReceipt:
        previous = self._check_breakpoints(command)
        if previous is not None:
            return previous
        assert self.debug is not None
        # The overlay never releases the announced head; queued nodes follow the new set.
        self.debug.breakpoints = command.breakpoints
        return self._accept(command)

    @replace_breakpoints.validator
    def validate_replace_breakpoints(self, command: DebugBreakpointCommand) -> None:
        self._check_breakpoints(command)

    # --- queries ------------------------------------------------------------------------

    @workflow.query
    def debug_reconnect(self) -> GraphDebugReconnectState:
        debug = self._require_debug("Debug reconnect is unavailable")
        return GraphDebugReconnectState(
            self.snapshot(),
            debug.breakpoints,
            debug.earliest(),
            debug.sequence,
            debug.frontier(),
        )

    @workflow.query(name=DEBUG_FRONTIER_QUERY)
    def debug_frontier(self) -> GraphDebugStatusState:
        debug = self._require_debug("Debug frontier is unavailable")
        return GraphDebugStatusState(self.snapshot(), debug.frontier())

    @workflow.query
    def debug_events(self, query: DebugEventQuery) -> GraphDebugEventBatch:
        debug = self._require_debug("Debug events are unavailable")
        try:
            events, gap = debug.page(query.after, query.limit)
        except ValueError:
            raise ApplicationError("Invalid debug event cursor", type="InvalidArgument") from None
        next_after = events[-1].sequence if events else query.after
        return GraphDebugEventBatch(
            self.snapshot(),
            events,
            debug.earliest(),
            debug.sequence,
            next_after,
            next_after < debug.sequence,
            gap,
        )

    @workflow.query
    def debug_breakpoints(self) -> DebugBreakpointState:
        debug = self._require_debug("Debug breakpoints are unavailable")
        return DebugBreakpointState(self.snapshot(), debug.breakpoints)

    @workflow.query
    def step_output(self, node_id: str) -> DebugStepOutput:
        self._require_debug("Debug step output is unavailable")
        step = self.steps.get(node_id)
        if (
            step is None
            or step.kind != "activity"
            or node_id not in self.completed
            or node_id not in self.activity_outputs
        ):
            raise _refuse("Debug step output is unavailable")
        return DebugStepOutput(self.snapshot(), node_id, self.activity_outputs[node_id])

    @workflow.query(name=DECISION_ROUTE_QUERY)
    def decision_route(self, node_id: str) -> GraphDecisionRoute:
        self._require_debug("Debug decision route is unavailable")
        step = self.steps.get(node_id)
        if step is None or step.kind != "decision" or node_id not in self.decisions:
            raise _refuse("Debug decision route is unavailable")
        return GraphDecisionRoute(
            self.snapshot(), node_id, self.decisions[node_id], self.decision_rules[node_id]
        )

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
        plan, tracker, debug = self.plan, self.tracker, self.debug
        if debug is not None and plan is not None:
            frontier = debug.frontier()
            return Snapshot(
                release_id=plan.binding.release_id,
                definition_digest=plan.definition_digest,
                runtime_version=plan.binding.runtime_version,
                node_id=frontier.next_node_id or (self.completed[-1] if self.completed else ""),
                state=debug.state(tracker is not None),
                revision=self.revision,
                completed_nodes=tuple(sorted(self.completed)),
            )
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
