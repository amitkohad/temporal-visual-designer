"""Routed, journaled start of `graph.v1` executions (RT-T03q, ADR 0073 s2).

`temporal_starts` and `starts` stay untouched and keep serving the proof interpreter. This
module adds the graph start journal, dispatcher and a service that routes by the explicit
`ReleaseBinding.runtime_version` of the active release. An already recorded start key is
answered from whichever repository holds it, so a later activation change never re-plans or
re-dispatches an existing execution.
"""

import hashlib
import json
import re
import sqlite3
from dataclasses import dataclass
from datetime import timedelta
from pathlib import Path
from threading import RLock
from typing import Protocol
from uuid import uuid4

from pydantic import JsonValue, TypeAdapter, ValidationError
from temporalio.client import Client
from temporalio.common import WorkflowIDConflictPolicy, WorkflowIDReusePolicy
from temporalio.exceptions import WorkflowAlreadyStartedError
from temporalio.service import RPCError

from nexusflow.contracts.graph import (
    GRAPH_RUNTIME_VERSION,
    WORKFLOW_TYPES,
    GraphPlan,
    canonical_graph_plan_json,
    graph_plan_digest,
)
from nexusflow.contracts.models import Identifier, Scope
from nexusflow.modules.durable_runtime.graph_preflight import compile_release_plan
from nexusflow.modules.durable_runtime.preflight import PlanError
from nexusflow.modules.durable_runtime.starts import (
    ActiveReleaseResolver,
    AsyncStartDispatcher,
    SQLiteStartRepository,
    StartAuthorization,
    StartError,
    StartReceipt,
    StartRequest,
)
from nexusflow.modules.durable_runtime.temporal_starts import SQLiteDispatchJournal
from nexusflow.modules.durable_runtime.types import ExecutionPlan

GRAPH_WORKFLOW_TYPE = WORKFLOW_TYPES[GRAPH_RUNTIME_VERSION]
_SOURCES = {"manual", "api", "schedule", "form", "webhook"}


@dataclass(frozen=True)
class GraphStartReceipt:
    execution_id: str
    plan: GraphPlan
    dispatched: bool


class AsyncGraphStartDispatcher(Protocol):
    async def start(self, execution_id: str, plan: GraphPlan) -> None: ...


class SQLiteGraphStartRepository:
    """Durable start intents of `graph.v1`, keyed like `SQLiteStartRepository`."""

    def __init__(self, database: str | Path) -> None:
        self._lock = RLock()
        self._db = sqlite3.connect(str(database), check_same_thread=False)
        self._db.execute("""CREATE TABLE IF NOT EXISTS graph_runtime_starts (
            org TEXT, env TEXT, project TEXT, workflow TEXT, source TEXT, key TEXT,
            fingerprint TEXT NOT NULL, execution TEXT NOT NULL UNIQUE,
            plan TEXT NOT NULL, dispatched INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY (org, env, project, workflow, source, key))""")
        self._db.commit()

    def close(self) -> None:
        self._db.close()

    @staticmethod
    def _key(request: StartRequest) -> tuple[str, ...]:
        return (
            request.scope.organization_id,
            request.scope.environment_id,
            request.project_id,
            request.workflow_id,
            request.source,
            request.idempotency_key,
        )

    def lookup(self, request: StartRequest, fingerprint: str) -> GraphStartReceipt | None:
        with self._lock:
            row = self._db.execute(
                """SELECT fingerprint, execution, plan, dispatched FROM graph_runtime_starts
                WHERE org=? AND env=? AND project=? AND workflow=? AND source=? AND key=?""",
                self._key(request),
            ).fetchone()
        if row is None:
            return None
        if row[0] != fingerprint:
            raise StartError("conflict", "Start key already used with different input")
        return GraphStartReceipt(row[1], GraphPlan.model_validate_json(row[2]), bool(row[3]))

    def reserve(
        self, request: StartRequest, fingerprint: str, plan: GraphPlan
    ) -> GraphStartReceipt:
        with self._lock, self._db:
            self._db.execute(
                "INSERT OR IGNORE INTO graph_runtime_starts VALUES (?,?,?,?,?,?,?,?,?,0)",
                (
                    *self._key(request),
                    fingerprint,
                    "nf-" + uuid4().hex,
                    canonical_graph_plan_json(plan),
                ),
            )
        receipt = self.lookup(request, fingerprint)
        assert receipt is not None
        return receipt

    def acknowledge(self, execution_id: str) -> None:
        with self._lock, self._db:
            self._db.execute(
                "UPDATE graph_runtime_starts SET dispatched=1 WHERE execution=?", (execution_id,)
            )

    def execution(
        self, scope: Scope, project_id: str, execution_id: str
    ) -> GraphStartReceipt | None:
        """Internal scoped lookup; callers must freshly authorize before use."""
        with self._lock:
            row = self._db.execute(
                "SELECT plan, dispatched FROM graph_runtime_starts "
                "WHERE org=? AND env=? AND project=? AND execution=?",
                (scope.organization_id, scope.environment_id, project_id, execution_id),
            ).fetchone()
        if row is None:
            return None
        return GraphStartReceipt(execution_id, GraphPlan.model_validate_json(row[0]), bool(row[1]))


class GraphStartDispatcher:
    """Conservative start of `NexusFlowGraphV1`; the journal never deletes claims."""

    def __init__(
        self,
        client: Client,
        journal: SQLiteDispatchJournal,
        scope: Scope,
        task_queue: str,
        *,
        rpc_timeout: timedelta = timedelta(seconds=10),
    ) -> None:
        if not task_queue.strip() or len(task_queue) > 255 or rpc_timeout <= timedelta(0):
            raise ValueError("A task queue and positive RPC timeout are required")
        self.client = client
        self.journal = journal
        self.scope = scope
        self.task_queue = task_queue
        self.rpc_timeout = rpc_timeout
        self.route = json.dumps(
            [
                client.service_client.config.target_host,
                client.namespace,
                task_queue,
                scope.organization_id,
                scope.environment_id,
            ],
            separators=(",", ":"),
        )

    async def start(self, execution_id: str, plan: GraphPlan) -> None:
        if (plan.binding.organization_id, plan.binding.environment_id) != (
            self.scope.organization_id,
            self.scope.environment_id,
        ):
            raise PermissionError("Execution scope does not match dispatcher")
        if (
            not re.fullmatch(r"nf-[a-f0-9]{32}", execution_id)
            or plan.binding.runtime_version != GRAPH_RUNTIME_VERSION
        ):
            raise StartError("invalid_input", "Unsupported execution ID or interpreter")
        encoded = canonical_graph_plan_json(plan)
        claimed, run_id = self.journal.claim(execution_id, self.route, graph_plan_digest(plan))
        if run_id is not None:
            return
        try:
            if claimed:
                try:
                    handle = await self.client.start_workflow(
                        GRAPH_WORKFLOW_TYPE,
                        encoded,
                        id=execution_id,
                        task_queue=self.task_queue,
                        id_reuse_policy=WorkflowIDReusePolicy.REJECT_DUPLICATE,
                        id_conflict_policy=WorkflowIDConflictPolicy.FAIL,
                        rpc_timeout=self.rpc_timeout,
                    )
                except WorkflowAlreadyStartedError:
                    pass
                else:
                    if handle.result_run_id is None:
                        raise OSError("Start acknowledgement has no run ID")
                    self.journal.acknowledge(execution_id, handle.result_run_id)
                    return
            await self._reconcile(execution_id, encoded)
        except (RPCError, TimeoutError) as error:
            raise OSError("Temporal start acknowledgement is unavailable") from error

    async def _reconcile(self, execution_id: str, encoded: str) -> None:
        description = await self.client.get_workflow_handle(execution_id).describe(
            rpc_timeout=self.rpc_timeout
        )
        handle = self.client.get_workflow_handle(execution_id, run_id=description.run_id)
        events = handle.fetch_history_events(page_size=1, rpc_timeout=self.rpc_timeout)
        try:
            event = await anext(events)
        except StopAsyncIteration:
            raise StartError("conflict", "Execution start history is missing") from None
        if not event.HasField("workflow_execution_started_event_attributes"):
            raise StartError("conflict", "Execution start history is invalid")
        started = event.workflow_execution_started_event_attributes
        if (
            started.workflow_type.name != GRAPH_WORKFLOW_TYPE
            or started.task_queue.name != self.task_queue
        ):
            raise StartError("conflict", "Execution belongs to another workflow or queue")
        try:
            values = await self.client.data_converter.decode(started.input.payloads, [str])
        except Exception:
            raise StartError("conflict", "Execution start payload cannot be verified") from None
        if values != [encoded]:
            raise StartError("conflict", "Execution has another immutable plan")
        self.journal.acknowledge(execution_id, description.run_id)


class AsyncRoutedStartService:
    """Start boundary that routes by the active release's explicit runtime version."""

    def __init__(
        self,
        proof_repository: SQLiteStartRepository,
        graph_repository: SQLiteGraphStartRepository,
        authorization: StartAuthorization,
        releases: ActiveReleaseResolver,
        proof_dispatcher: AsyncStartDispatcher,
        graph_dispatcher: AsyncGraphStartDispatcher,
    ) -> None:
        self.proof_repository = proof_repository
        self.graph_repository = graph_repository
        self.authorization = authorization
        self.releases = releases
        self.proof_dispatcher = proof_dispatcher
        self.graph_dispatcher = graph_dispatcher

    async def start(self, request: StartRequest) -> StartReceipt | GraphStartReceipt:
        # Authorization precedes lookup, including retries of acknowledged starts.
        self.authorization.authorize(request.scope, request.project_id)
        try:
            for value in (request.project_id, request.workflow_id, request.idempotency_key):
                TypeAdapter(Identifier).validate_python(value)
            if request.source not in _SOURCES or len(request.input_json.encode()) > 65536:
                raise ValueError
            inputs = TypeAdapter(dict[str, JsonValue]).validate_json(request.input_json)
            canonical = json.dumps(inputs, sort_keys=True, separators=(",", ":"), allow_nan=False)
        except (ValidationError, ValueError, UnicodeError, RecursionError):
            raise StartError("invalid_input", "Invalid start request") from None
        fingerprint = hashlib.sha256(canonical.encode()).hexdigest()
        proof = self.proof_repository.lookup(request, fingerprint)
        graph = self.graph_repository.lookup(request, fingerprint)
        if proof is not None and graph is not None:
            raise StartError("conflict", "Start key belongs to two runtime versions")
        existing = proof or graph
        if existing is None:
            binding, definition = self.releases.resolve(
                request.scope, request.project_id, request.workflow_id
            )
            try:
                plan = compile_release_plan(definition, binding, request.scope, inputs=inputs)
            except PlanError:
                raise StartError("invalid_input", "Workflow cannot be started") from None
            if plan.workflow_id != request.workflow_id:
                raise StartError("invalid_input", "Resolved workflow does not match request")
            if isinstance(plan, GraphPlan):
                existing = self.graph_repository.reserve(request, fingerprint, plan)
            else:
                existing = self.proof_repository.reserve(request, fingerprint, plan)
        if not existing.dispatched:
            try:
                if isinstance(existing.plan, GraphPlan):
                    await self.graph_dispatcher.start(existing.execution_id, existing.plan)
                else:
                    assert isinstance(existing.plan, ExecutionPlan)
                    await self.proof_dispatcher.start(existing.execution_id, existing.plan)
            except OSError:
                raise StartError(
                    "unavailable", "Start delivery pending; retry the same key"
                ) from None
            if isinstance(existing, GraphStartReceipt):
                self.graph_repository.acknowledge(existing.execution_id)
            else:
                self.proof_repository.acknowledge(existing.execution_id)
        if isinstance(existing, GraphStartReceipt):
            return GraphStartReceipt(existing.execution_id, existing.plan, True)
        return StartReceipt(existing.execution_id, existing.plan, True)

    def execution(
        self, scope: Scope, project_id: str, execution_id: str
    ) -> StartReceipt | GraphStartReceipt | None:
        """Internal scoped lookup across both runtimes; callers must freshly authorize first."""
        return self.proof_repository.execution(
            scope, project_id, execution_id
        ) or self.graph_repository.execution(scope, project_id, execution_id)
