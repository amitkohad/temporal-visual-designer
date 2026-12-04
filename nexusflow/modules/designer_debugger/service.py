"""Authorize, freeze and dispatch Dev snapshots without changing activation pointers."""

import hashlib
import json
import math
import sqlite3
from datetime import UTC, datetime
from typing import get_args
from uuid import uuid4

from pydantic import JsonValue, TypeAdapter, ValidationError

from nexusflow.contracts.graph import (
    GRAPH_RUNTIME_VERSION,
    PROOF_RUNTIME_VERSION,
    DecisionRouteInspection,
    GraphDebugEvents,
    GraphPlan,
)
from nexusflow.contracts.models import (
    ActivityRef,
    DataSchema,
    Identifier,
    Scope,
    WorkflowDefinition,
)
from nexusflow.modules.activity_catalog.catalog_types import CatalogEntry, CatalogRepository
from nexusflow.modules.activity_catalog.digests import bundle_digest
from nexusflow.modules.activity_catalog.types import ActivityManifest, CatalogError
from nexusflow.modules.designer_debugger import graph_service
from nexusflow.modules.designer_debugger.breakpoint_types import (
    DebugBreakpointControl,
    DebugBreakpoints,
)
from nexusflow.modules.designer_debugger.event_types import DebugEvent, DebugEvents
from nexusflow.modules.designer_debugger.graph_types import (
    GraphDebugReconnect,
    GraphDebugRuntime,
    GraphDebugStatus,
)
from nexusflow.modules.designer_debugger.inspection import MAX_RESPONSE_BYTES, inspect_values
from nexusflow.modules.designer_debugger.inspection import inspect_inputs as inspect_debug_inputs
from nexusflow.modules.designer_debugger.inspection_types import DebugInputInspection
from nexusflow.modules.designer_debugger.listing_types import DebugSessionPage
from nexusflow.modules.designer_debugger.output_types import DebugOutputInspection
from nexusflow.modules.designer_debugger.reconnect_types import MAX_RECONNECT_BYTES, DebugReconnect
from nexusflow.modules.designer_debugger.repository import SQLiteDebugSessionRepository
from nexusflow.modules.designer_debugger.step_input_types import DebugStepInputInspection
from nexusflow.modules.designer_debugger.types import (
    DebugControl,
    DebugError,
    DebugRecord,
    DebugRuntime,
    DebugSession,
    DebugStart,
    DebugStatus,
)
from nexusflow.modules.durable_runtime.graph_debug import (
    GraphDebugReconnectState,
    GraphDebugStatusState,
)
from nexusflow.modules.durable_runtime.graph_preflight import compile_release_plan
from nexusflow.modules.durable_runtime.preflight import PlanError
from nexusflow.modules.durable_runtime.types import (
    DEBUG_EVENT_PAGE_LIMIT,
    DEBUG_EVENT_RETENTION,
    CommandReceipt,
    DebugBreakpointCommand,
    DebugBreakpointState,
    DebugCommand,
    DebugEventBatch,
    DebugEventQuery,
    DebugEventState,
    DebugReconnectState,
    DebugRuntimeEvent,
    DebugStepOutput,
    ExecutionPlan,
    ReleaseBinding,
    Snapshot,
)
from nexusflow.modules.identity_environments.types import Environment
from nexusflow.modules.package_promotion.service import validate_release
from nexusflow.modules.package_promotion.types import (
    ActivationError,
    ActivationReadiness,
    ActivationRequest,
)
from nexusflow.modules.project_versioning.canonical import canonical, digest, executable
from nexusflow.modules.project_versioning.types import (
    ProjectAuthorization,
    ProjectContent,
    ProjectRepository,
    Release,
    VersioningError,
)


class DebugSessionService:
    def __init__(
        self,
        repository: SQLiteDebugSessionRepository,
        projects: ProjectRepository,
        authorization: ProjectAuthorization,
        runtime: DebugRuntime,
        placement: Environment,
        readiness: ActivationReadiness,
        catalog: CatalogRepository | None = None,
    ) -> None:
        self.repository, self.projects, self.authorization = repository, projects, authorization
        self.runtime, self.placement, self.readiness = runtime, placement, readiness
        self.catalog = catalog

    def _authorize(self, scope: Scope, project_id: str, session_id: str | None = None) -> str:
        actor = self.authorization.authorize(scope, "debug.execute", project_id)
        if scope.environment_id != "dev":
            raise DebugError("forbidden", "Debug sessions are restricted to Dev")
        try:
            TypeAdapter(Identifier).validate_python(project_id, strict=True)
            if session_id is not None:
                TypeAdapter(Identifier).validate_python(session_id, strict=True)
        except ValidationError:
            raise DebugError("invalid_request", "Invalid debug identifier") from None
        return actor

    def list_sessions(
        self,
        scope: Scope,
        project_id: str,
        *,
        limit: int = 50,
        cursor: str | None = None,
    ) -> DebugSessionPage:
        """Discover only this freshly authorized owner's saved session metadata."""
        actor = self._authorize(scope, project_id)
        try:
            return self.repository.list_sessions(scope, project_id, actor, limit, cursor)
        except (
            OSError,
            RuntimeError,
            sqlite3.Error,
            ValidationError,
            ValueError,
            TypeError,
            RecursionError,
        ):
            raise DebugError("unavailable", "Debug session history is unavailable") from None

    def _bound(self, record: DebugRecord, actor: str) -> None:
        if record.session.actor_id != actor:
            raise DebugError("forbidden", "Debug session belongs to another actor")
        if record.placement != self.placement:
            raise DebugError("conflict", "Debug session placement has changed")

    async def start(self, scope: Scope, project_id: str, request: DebugStart) -> DebugSession:
        return await self._start(scope, project_id, request)

    async def rerun(
        self, scope: Scope, project_id: str, session_id: str, request: DebugStart
    ) -> DebugSession:
        """Start an explicit fresh snapshot while keeping the selected session unchanged."""
        try:
            parent = self._record(scope, project_id, session_id)
            if request.operation_id == parent.request.operation_id:
                raise DebugError("conflict", "A rerun requires a new operation identifier")
            if request.workflow_id != parent.session.workflow_id:
                raise DebugError("conflict", "A rerun must select the original workflow")
            return await self._start(scope, project_id, request, parent.session.session_id)
        except PermissionError:
            # Keep an authorization port's explicit denial distinct from a
            # storage/provider outage, as on the normal start path.
            raise
        except (
            OSError,
            RuntimeError,
            sqlite3.Error,
            ValidationError,
            ValueError,
            TypeError,
            RecursionError,
        ):
            raise DebugError("unavailable", "Debug rerun provider is unavailable") from None

    async def _start(
        self,
        scope: Scope,
        project_id: str,
        request: DebugStart,
        parent_session_id: str | None = None,
    ) -> DebugSession:
        actor = self._authorize(scope, project_id)
        if self.placement.scope != scope:
            raise DebugError("forbidden", "Debug placement does not match scope")
        try:
            record = self.repository.operation(scope, project_id, request.operation_id)
            if record is None:
                record = self._prepare(scope, project_id, request, actor)
                record = self.repository.prepare(record, parent_session_id)
            self._bound(record, actor)
            self.repository.assert_origin(record, parent_session_id)
            if record.request != request:
                raise DebugError("conflict", "Debug operation already has another request")
            if record.session.state == "started":
                return record.session
            run_id = await self.runtime.start(
                record.placement, record.session.execution_id, record.plan
            )
            return self.repository.acknowledge(
                scope, project_id, record.session.session_id, run_id
            ).session
        except (
            OSError,
            RuntimeError,
            sqlite3.Error,
            ValidationError,
            ValueError,
            TypeError,
            RecursionError,
        ):
            raise DebugError("unavailable", "Debug provider is unavailable") from None
        except VersioningError as error:
            raise DebugError(error.code, "Debug source revision is unavailable") from None

    def _prepare(
        self, scope: Scope, project_id: str, request: DebugStart, actor: str
    ) -> DebugRecord:
        revision = self.projects.revision(scope, project_id, request.source_revision)
        if (revision.scope, revision.project_id, revision.number) != (
            scope,
            project_id,
            request.source_revision,
        ):
            raise DebugError("unavailable", "Source revision binding is invalid")
        if len(revision.content_json.encode()) > 4_000_000:
            raise DebugError("invalid_request", "Debug project exceeds limits")
        content = ProjectContent.model_validate_json(revision.content_json)
        references = {ref.model_dump_json(): ref for ref in content.activity_refs}
        references.update(
            {
                node.activity_ref.model_dump_json(): node.activity_ref
                for workflow in content.workflows
                for node in workflow.nodes
                if node.activity_ref is not None
            }
        )
        artifacts = [
            ref.model_dump(mode="json")
            for ref in sorted(
                references.values(),
                key=lambda ref: (ref.activity_id, ref.version, ref.artifact_digest),
            )
        ]
        session_id = (
            "debug-"
            + hashlib.sha256(
                canonical(
                    [scope.organization_id, scope.environment_id, project_id, request.operation_id]
                ).encode()
            ).hexdigest()
        )
        release = Release(
            scope,
            project_id,
            session_id,
            revision.number,
            canonical(content.model_dump(mode="json")),
            canonical(artifacts),
            digest({"content": content.model_dump(mode="json"), "artifacts": artifacts}),
            digest({"content": executable(content), "artifacts": artifacts}),
            actor,
            datetime.now(UTC).isoformat(),
        )
        runtime_version = request.runtime_version or PROOF_RUNTIME_VERSION
        activation = ActivationRequest(
            project_id=project_id,
            release_id=session_id,
            configuration_revision=request.configuration_revision,
            operation_id=request.operation_id,
            expected_revision=0,
            runtime_version=runtime_version,
        )
        try:
            validate_release(release, scope, activation)
            if self.readiness.validate(scope, release, activation):
                raise DebugError("incompatible_release", "Debug source or destination is not ready")
            workflow = next(
                (item for item in content.workflows if item.workflow_id == request.workflow_id),
                None,
            )
            if workflow is None:
                raise DebugError("not_found", "Debug workflow was not found")
            plan = compile_release_plan(
                workflow.model_dump_json(),
                ReleaseBinding(
                    scope.organization_id,
                    scope.environment_id,
                    session_id,
                    release.executable_digest,
                    request.configuration_revision,
                    runtime_version,
                ),
                scope,
                inputs=request.input,
                debug=True,
                breakpoints=request.breakpoints,
            )
            self.readiness.retain(scope, release, session_id)
        except (ActivationError, PlanError) as error:
            raise DebugError("incompatible_release", "Debug source cannot execute") from error
        session = DebugSession(
            session_id=session_id,
            project_id=project_id,
            source_revision=revision.number,
            workflow_id=request.workflow_id,
            configuration_revision=request.configuration_revision,
            definition_digest=plan.definition_digest,
            actor_id=actor,
            created_at=release.created_at,
            execution_id="nf-" + uuid4().hex,
            temporal_run_id=None,
            state="dispatch_pending",
        )
        return DebugRecord(request, session, self.placement, plan)

    def _record(self, scope: Scope, project_id: str, session_id: str) -> DebugRecord:
        actor = self._authorize(scope, project_id, session_id)
        record = self.repository.get(scope, project_id, session_id)
        self._bound(record, actor)
        if record.session.state != "started" or record.session.temporal_run_id is None:
            raise DebugError("conflict", "Debug dispatch has not been acknowledged")
        return record

    @staticmethod
    def _snapshot(record: DebugRecord, snapshot: Snapshot) -> None:
        if (snapshot.release_id, snapshot.definition_digest, snapshot.runtime_version) != (
            record.plan.binding.release_id,
            record.plan.definition_digest,
            record.plan.binding.runtime_version,
        ):
            raise DebugError("unavailable", "Debug runtime binding does not match")

    async def status(
        self, scope: Scope, project_id: str, session_id: str
    ) -> DebugStatus | GraphDebugStatus:
        try:
            record = self._record(scope, project_id, session_id)
            assert record.session.temporal_run_id is not None
            plan = graph_service.graph_plan(record)
            if plan is not None:
                state = await self._graph_runtime().graph_status(
                    record.placement, record.session.execution_id, record.session.temporal_run_id
                )
                if not isinstance(state, GraphDebugStatusState) or not isinstance(
                    state.snapshot, Snapshot
                ):
                    raise DebugError("unavailable", "Debug status metadata is invalid")
                self._snapshot(record, state.snapshot)
                graph_service.check_snapshot(plan, state.snapshot)
                return GraphDebugStatus(
                    session=record.session,
                    snapshot=state.snapshot,
                    frontier=graph_service.frontier(plan, state.frontier, state.snapshot),
                )
            snapshot = await self.runtime.snapshot(
                record.placement, record.session.execution_id, record.session.temporal_run_id
            )
            self._snapshot(record, snapshot)
            return DebugStatus(session=record.session, snapshot=snapshot)
        except (
            OSError,
            RuntimeError,
            sqlite3.Error,
            ValidationError,
            ValueError,
            TypeError,
            RecursionError,
        ):
            raise DebugError("unavailable", "Debug provider is unavailable") from None

    def _graph_runtime(self) -> GraphDebugRuntime:
        runtime = self.runtime
        if not all(
            callable(getattr(runtime, name, None))
            for name in ("graph_status", "graph_reconnect", "graph_events", "decision_route")
        ):
            raise DebugError("unavailable", "Graph debug runtime is unavailable")
        return runtime  # type: ignore[return-value]

    async def control(
        self, scope: Scope, project_id: str, session_id: str, request: DebugControl
    ) -> CommandReceipt:
        try:
            record = self._record(scope, project_id, session_id)
            previous = self.repository.claim_command(scope, project_id, session_id, request)
            if previous is not None:
                return previous
            assert record.session.temporal_run_id is not None
            snapshot = await self.runtime.snapshot(
                record.placement, record.session.execution_id, record.session.temporal_run_id
            )
            self._snapshot(record, snapshot)
            receipt = await self.runtime.control(
                record.placement,
                record.session.execution_id,
                record.session.temporal_run_id,
                DebugCommand(
                    request.command_id, request.node_id, request.action, request.expected_revision
                ),
            )
            return self.repository.acknowledge_command(
                scope, project_id, session_id, request, receipt
            )
        except (
            OSError,
            RuntimeError,
            sqlite3.Error,
            ValidationError,
            ValueError,
            TypeError,
            RecursionError,
        ):
            raise DebugError("unavailable", "Debug provider is unavailable") from None

    def _source_workflow(
        self, scope: Scope, project_id: str, record: DebugRecord
    ) -> WorkflowDefinition:
        revision = self.projects.revision(scope, project_id, record.session.source_revision)
        if (revision.scope, revision.project_id, revision.number) != (
            scope,
            project_id,
            record.session.source_revision,
        ) or len(revision.content_json.encode()) > 4_000_000:
            raise DebugError("unavailable", "Debug source binding is unavailable")
        content = ProjectContent.model_validate_json(revision.content_json)
        workflow = next(
            (item for item in content.workflows if item.workflow_id == record.session.workflow_id),
            None,
        )
        if workflow is None:
            raise DebugError("unavailable", "Debug source binding is unavailable")
        encoded = json.dumps(
            workflow.model_dump(mode="json"),
            sort_keys=True,
            separators=(",", ":"),
            allow_nan=False,
        )
        checksum = "sha256:" + hashlib.sha256(encoded.encode()).hexdigest()
        if checksum != record.plan.definition_digest:
            raise DebugError("unavailable", "Debug source binding is unavailable")
        return workflow

    async def reconnect(
        self, scope: Scope, project_id: str, session_id: str
    ) -> DebugReconnect | GraphDebugReconnect:
        """Read one atomic metadata baseline and resume cursor from the pinned run."""
        try:
            record = self._record(scope, project_id, session_id)
            if isinstance(record.plan, GraphPlan):
                return await self._graph_reconnect(record, record.plan)
            if not callable(getattr(self.runtime, "reconnect", None)):
                raise DebugError("unavailable", "Debug reconnect runtime is unavailable")
            assert record.session.temporal_run_id is not None
            state = await self.runtime.reconnect(
                record.placement, record.session.execution_id, record.session.temporal_run_id
            )
            if not isinstance(state, DebugReconnectState) or not isinstance(
                state.snapshot, Snapshot
            ):
                raise DebugError("unavailable", "Debug reconnect metadata is invalid")
            snapshot = state.snapshot
            self._snapshot(record, snapshot)
            nodes = tuple(step.node_id for step in record.plan.steps)
            TypeAdapter(tuple[Identifier, ...]).validate_python(nodes, strict=True)
            completed = snapshot.completed_nodes
            if (
                record.plan.binding.runtime_version != "proof.v1"
                or not 2 <= len(nodes) <= 100
                or len(set(nodes)) != len(nodes)
                or type(snapshot.state) is not str
                or snapshot.state not in get_args(DebugEventState)
                or type(snapshot.revision) is not int
                or not 0 <= snapshot.revision < 2**63
                or type(snapshot.node_id) is not str
                or type(completed) is not tuple
                or len(completed) > len(nodes)
                or completed != nodes[: len(completed)]
                or (snapshot.state == "starting" and completed != ())
                or (
                    snapshot.node_id == ""
                    and not (snapshot.state == "starting" and completed == ())
                )
                or (snapshot.node_id != "" and snapshot.node_id not in nodes)
            ):
                raise DebugError("unavailable", "Debug reconnect snapshot is invalid")
            if snapshot.state == "completed":
                if completed != nodes or snapshot.node_id != nodes[-1]:
                    raise DebugError("unavailable", "Debug reconnect completion is invalid")
            elif snapshot.node_id and len(completed) != nodes.index(snapshot.node_id):
                raise DebugError("unavailable", "Debug reconnect position is invalid")
            if (
                not self._breakpoint_targets(record, state.breakpoints)
                or type(state.earliest_sequence) is not int
                or type(state.latest_sequence) is not int
                or not 0 <= state.latest_sequence < 2**63
                or state.latest_sequence < snapshot.revision
                or state.earliest_sequence
                != (
                    max(1, state.latest_sequence - DEBUG_EVENT_RETENTION + 1)
                    if state.latest_sequence
                    else 0
                )
            ):
                raise DebugError("unavailable", "Debug reconnect cursor is invalid")
            if state.latest_sequence == 0:
                if snapshot.state != "starting" or snapshot.revision != 0 or completed != ():
                    raise DebugError("unavailable", "Debug reconnect baseline is inconsistent")
            elif snapshot.state == "starting":
                raise DebugError("unavailable", "Debug reconnect baseline is inconsistent")
            result = DebugReconnect(
                session_id=record.session.session_id,
                snapshot=snapshot,
                breakpoints=state.breakpoints,
                earliest_sequence=state.earliest_sequence,
                latest_sequence=state.latest_sequence,
                next_after=state.latest_sequence,
            )
            if len(result.model_dump_json().encode("utf-8")) > MAX_RECONNECT_BYTES:
                raise DebugError("unavailable", "Debug reconnect metadata exceeds limits")
            return result
        except PermissionError:
            raise
        except (
            OSError,
            RuntimeError,
            sqlite3.Error,
            ValidationError,
            ValueError,
            TypeError,
            RecursionError,
            OverflowError,
        ):
            raise DebugError("unavailable", "Debug reconnect provider is unavailable") from None

    async def _graph_reconnect(self, record: DebugRecord, plan: GraphPlan) -> GraphDebugReconnect:
        assert record.session.temporal_run_id is not None
        state = await self._graph_runtime().graph_reconnect(
            record.placement, record.session.execution_id, record.session.temporal_run_id
        )
        if not isinstance(state, GraphDebugReconnectState) or not isinstance(
            state.snapshot, Snapshot
        ):
            raise DebugError("unavailable", "Debug reconnect metadata is invalid")
        snapshot = state.snapshot
        self._snapshot(record, snapshot)
        graph_service.check_snapshot(plan, snapshot)
        frontier = graph_service.frontier(plan, state.frontier, snapshot)
        if (
            not self._breakpoint_targets(record, state.breakpoints)
            or type(state.earliest_sequence) is not int
            or type(state.latest_sequence) is not int
            or not 0 <= state.latest_sequence < 2**63
            or state.latest_sequence < snapshot.revision
            or state.earliest_sequence
            != (
                max(1, state.latest_sequence - DEBUG_EVENT_RETENTION + 1)
                if state.latest_sequence
                else 0
            )
        ):
            raise DebugError("unavailable", "Debug reconnect cursor is invalid")
        if state.latest_sequence == 0:
            if snapshot.state != "starting" or snapshot.revision != 0 or snapshot.completed_nodes:
                raise DebugError("unavailable", "Debug reconnect baseline is inconsistent")
        elif snapshot.state == "starting":
            raise DebugError("unavailable", "Debug reconnect baseline is inconsistent")
        result = GraphDebugReconnect(
            session_id=record.session.session_id,
            snapshot=snapshot,
            breakpoints=state.breakpoints,
            earliest_sequence=state.earliest_sequence,
            latest_sequence=state.latest_sequence,
            next_after=state.latest_sequence,
            frontier=frontier,
        )
        if len(result.model_dump_json().encode("utf-8")) > MAX_RECONNECT_BYTES:
            raise DebugError("unavailable", "Debug reconnect metadata exceeds limits")
        return result

    async def list_events(
        self,
        scope: Scope,
        project_id: str,
        session_id: str,
        *,
        after: int = 0,
        limit: int = DEBUG_EVENT_PAGE_LIMIT,
    ) -> DebugEvents | GraphDebugEvents:
        """Read a bounded exact-run metadata page without consulting mutable sources."""
        try:
            record = self._record(scope, project_id, session_id)
            if (
                type(after) is not int
                or not 0 <= after < 2**63
                or type(limit) is not int
                or not 1 <= limit <= DEBUG_EVENT_PAGE_LIMIT
            ):
                raise DebugError("invalid_request", "Invalid debug event page")
            plan = graph_service.graph_plan(record)
            if plan is not None:
                assert record.session.temporal_run_id is not None
                graph_batch = await self._graph_runtime().graph_events(
                    record.placement,
                    record.session.execution_id,
                    record.session.temporal_run_id,
                    DebugEventQuery(after, limit),
                )
                if isinstance(getattr(graph_batch, "snapshot", None), Snapshot):
                    self._snapshot(record, graph_batch.snapshot)
                return graph_service.event_page(record, plan, graph_batch, after, limit)
            if not callable(getattr(self.runtime, "events", None)):
                raise DebugError("unavailable", "Debug event runtime is unavailable")
            assert record.session.temporal_run_id is not None
            batch = await self.runtime.events(
                record.placement,
                record.session.execution_id,
                record.session.temporal_run_id,
                DebugEventQuery(after, limit),
            )
            return self._event_page(record, batch, after, limit)
        except PermissionError:
            raise
        except (
            OSError,
            RuntimeError,
            sqlite3.Error,
            ValidationError,
            ValueError,
            TypeError,
            RecursionError,
            OverflowError,
        ):
            raise DebugError("unavailable", "Debug events are unavailable") from None

    def _event_page(
        self, record: DebugRecord, batch: DebugEventBatch, after: int, limit: int
    ) -> DebugEvents:
        if (
            not isinstance(batch, DebugEventBatch)
            or not isinstance(batch.snapshot, Snapshot)
            or type(batch.snapshot.revision) is not int
            or not 0 <= batch.snapshot.revision < 2**63
            or type(batch.events) is not tuple
            or len(batch.events) > limit
            or any(
                type(value) is not int or not 0 <= value < 2**63
                for value in (batch.earliest_sequence, batch.latest_sequence, batch.next_after)
            )
            or type(batch.has_more) is not bool
            or type(batch.gap) is not bool
        ):
            raise DebugError("unavailable", "Debug event page binding is invalid")
        self._snapshot(record, batch.snapshot)
        earliest, latest = batch.earliest_sequence, batch.latest_sequence
        if (latest == 0 and earliest != 0) or (
            latest > 0 and earliest != max(1, latest - DEBUG_EVENT_RETENTION + 1)
        ):
            raise DebugError("unavailable", "Debug event retention window is invalid")
        if after > latest:
            raise DebugError("invalid_request", "Debug event cursor is ahead of this run")
        expected_gap = earliest > 0 and after < earliest - 1
        start = max(after + 1, earliest)
        expected_count = min(limit, max(0, latest - start + 1))
        if batch.gap != expected_gap or len(batch.events) != expected_count:
            raise DebugError("unavailable", "Debug event page sequence is invalid")
        nodes = {step.node_id for step in record.plan.steps}
        events: list[DebugEvent] = []
        previous_revision = 0
        for index, event in enumerate(batch.events):
            if not isinstance(event, DebugRuntimeEvent):
                raise DebugError("unavailable", "Debug event metadata is invalid")
            parsed = DebugEvent.model_validate(
                {
                    "sequence": event.sequence,
                    "kind": event.kind,
                    "node_id": event.node_id,
                    "state": event.state,
                    "revision": event.revision,
                }
            )
            if (
                parsed.sequence != start + index
                or parsed.revision < previous_revision
                or parsed.revision > batch.snapshot.revision
                or (parsed.node_id is not None and parsed.node_id not in nodes)
                or (
                    parsed.node_id is None
                    and parsed.kind not in {"completed", "failed", "cancelled"}
                )
            ):
                raise DebugError("unavailable", "Debug event metadata binding is invalid")
            previous_revision = parsed.revision
            events.append(parsed)
        next_after = events[-1].sequence if events else after
        if batch.next_after != next_after or batch.has_more != (next_after < latest):
            raise DebugError("unavailable", "Debug event continuation is invalid")
        result = DebugEvents(
            session_id=record.session.session_id,
            events=tuple(events),
            earliest_sequence=earliest,
            latest_sequence=latest,
            next_after=next_after,
            has_more=batch.has_more,
            gap=batch.gap,
        )
        if len(result.model_dump_json().encode("utf-8")) > MAX_RESPONSE_BYTES:
            raise DebugError("unavailable", "Debug event response exceeds limits")
        return result

    @staticmethod
    def _breakpoint_targets(record: DebugRecord, values: tuple[str, ...]) -> bool:
        plan = graph_service.graph_plan(record)
        eligible = (
            graph_service.gated_nodes(plan)
            if plan is not None
            else {
                step.node_id
                for step in record.plan.steps
                if step.kind in {"activity", "approval", "wait"}
            }
        )
        return (
            type(values) is tuple
            and len(values) <= 100
            and all(type(value) is str and value in eligible for value in values)
            and values == tuple(sorted(set(values)))
        )

    async def get_breakpoints(
        self, scope: Scope, project_id: str, session_id: str
    ) -> DebugBreakpoints:
        """Read the active runtime overlay, never the mutable project draft."""
        try:
            record = self._record(scope, project_id, session_id)
            if not callable(getattr(self.runtime, "breakpoints", None)):
                raise DebugError("unavailable", "Debug breakpoint runtime is unavailable")
            assert record.session.temporal_run_id is not None
            state = await self.runtime.breakpoints(
                record.placement, record.session.execution_id, record.session.temporal_run_id
            )
            if (
                not isinstance(state, DebugBreakpointState)
                or not isinstance(state.snapshot, Snapshot)
                or not self._breakpoint_targets(record, state.breakpoints)
                or type(state.snapshot.revision) is not int
                or not 0 <= state.snapshot.revision < 2**63
            ):
                raise DebugError("unavailable", "Debug breakpoint state is invalid")
            self._snapshot(record, state.snapshot)
            return DebugBreakpoints(
                session_id=record.session.session_id,
                revision=state.snapshot.revision,
                breakpoints=state.breakpoints,
            )
        except (
            OSError,
            RuntimeError,
            sqlite3.Error,
            ValidationError,
            ValueError,
            TypeError,
            RecursionError,
        ):
            raise DebugError("unavailable", "Debug breakpoint provider is unavailable") from None

    async def replace_breakpoints(
        self,
        scope: Scope,
        project_id: str,
        session_id: str,
        request: DebugBreakpointControl,
    ) -> CommandReceipt:
        """Reserve a shared command identity before updating a paused exact run."""
        try:
            record = self._record(scope, project_id, session_id)
            previous = self.repository.claim_command(scope, project_id, session_id, request)
            if previous is not None:
                if type(previous.revision) is not int or not 1 <= previous.revision < 2**63:
                    raise DebugError("unavailable", "Debug breakpoint receipt is invalid")
                return previous
            if not self._breakpoint_targets(record, request.breakpoints):
                raise DebugError("invalid_request", "Invalid debug breakpoint targets")
            if not callable(getattr(self.runtime, "replace_breakpoints", None)):
                raise DebugError("unavailable", "Debug breakpoint runtime is unavailable")
            assert record.session.temporal_run_id is not None
            snapshot = await self.runtime.snapshot(
                record.placement, record.session.execution_id, record.session.temporal_run_id
            )
            self._snapshot(record, snapshot)
            receipt = await self.runtime.replace_breakpoints(
                record.placement,
                record.session.execution_id,
                record.session.temporal_run_id,
                DebugBreakpointCommand(
                    request.command_id,
                    request.node_id,
                    request.breakpoints,
                    request.expected_revision,
                ),
            )
            if (
                not isinstance(receipt, CommandReceipt)
                or receipt.command_id != request.command_id
                or type(receipt.revision) is not int
                or not 1 <= receipt.revision < 2**63
            ):
                raise DebugError("unavailable", "Debug breakpoint receipt is invalid")
            return self.repository.acknowledge_command(
                scope, project_id, session_id, request, receipt
            )
        except (
            OSError,
            RuntimeError,
            sqlite3.Error,
            ValidationError,
            ValueError,
            TypeError,
            RecursionError,
        ):
            raise DebugError("unavailable", "Debug breakpoint provider is unavailable") from None

    async def inspect_inputs(
        self, scope: Scope, project_id: str, session_id: str
    ) -> DebugInputInspection:
        """Inspect frozen inputs under the exact original schema without touching runtime."""
        try:
            record = self._record(scope, project_id, session_id)
            workflow = self._source_workflow(scope, project_id, record)
            return inspect_debug_inputs(record, workflow.input_schema)
        except (
            OSError,
            RuntimeError,
            sqlite3.Error,
            ValidationError,
            ValueError,
            TypeError,
            RecursionError,
            VersioningError,
        ):
            raise DebugError("unavailable", "Debug inspection is unavailable") from None

    @staticmethod
    def _output_object(encoded: str) -> dict[str, JsonValue]:
        def unique(pairs: list[tuple[str, JsonValue]]) -> dict[str, JsonValue]:
            value: dict[str, JsonValue] = {}
            for key, item in pairs:
                if key in value:
                    raise ValueError("Duplicate output key")
                value[key] = item
            return value

        def finite(value: str) -> float:
            number = float(value)
            if not math.isfinite(number):
                raise ValueError("Non-finite output number")
            return number

        def reject_constant(value: str) -> None:
            raise ValueError("Invalid output constant")

        result = json.loads(
            encoded, object_pairs_hook=unique, parse_float=finite, parse_constant=reject_constant
        )
        if type(result) is not dict:
            raise ValueError("Output root must be an object")
        return result

    async def inspect_step_input(
        self, scope: Scope, project_id: str, session_id: str, node_id: str
    ) -> DebugStepInputInspection:
        """Inspect the frozen literal mapping, without consulting or advancing runtime."""
        try:
            record = self._record(scope, project_id, session_id)
            try:
                TypeAdapter(Identifier).validate_python(node_id, strict=True)
            except ValidationError:
                raise DebugError("invalid_request", "Invalid debug node identifier") from None
            workflow = self._source_workflow(scope, project_id, record)
            plan = graph_service.graph_plan(record)
            if plan is not None:
                graph_step = graph_service.http_step(plan, workflow, node_id)
                source, schema = graph_service.http_input(graph_step)
                assert graph_step.activity_ref is not None
                return self._bounded(
                    DebugStepInputInspection,
                    record,
                    node_id,
                    graph_step.activity_ref,
                    source,
                    schema,
                )
            node = next((item for item in workflow.nodes if item.node_id == node_id), None)
            if node is None:
                raise DebugError("not_found", "Debug node was not found")
            if node.kind != "activity" or node.activity_ref is None:
                raise DebugError("conflict", "Debug node has no activity input")
            reference = node.activity_ref
            assert isinstance(record.plan, ExecutionPlan)
            step = next((item for item in record.plan.steps if item.node_id == node_id), None)
            if step is None or (
                step.kind,
                step.activity_id,
                step.activity_version,
                step.artifact_digest,
            ) != ("activity", reference.activity_id, reference.version, reference.artifact_digest):
                raise DebugError("unavailable", "Debug activity binding is unavailable")
            if type(step.input_json) is not str or len(step.input_json.encode("utf-8")) > 65536:
                raise DebugError("unavailable", "Frozen debug step input is unavailable")
            # The proof dispatches this literal mapping separately from workflow
            # inputs. Never merge values or imply dynamic expression resolution.
            source = self._output_object(step.input_json)
            if canonical(source) != canonical(node.input_mapping):
                raise DebugError("unavailable", "Frozen debug step input binding is unavailable")
            if self.catalog is None:
                raise DebugError("unavailable", "Debug input schema is unavailable")
            entry = self.catalog.get(scope, reference)
            if (
                not isinstance(entry, CatalogEntry)
                or entry.scope != scope
                or entry.reference != reference
                or type(entry.manifest_json) is not str
                or len(entry.manifest_json.encode("utf-8")) > 262144
            ):
                raise DebugError("unavailable", "Debug input schema binding is unavailable")
            manifest = ActivityManifest.model_validate_json(entry.manifest_json)
            if (
                manifest.descriptor.activity_ref != reference
                or bundle_digest(manifest) != reference.artifact_digest
            ):
                raise DebugError("unavailable", "Debug input schema binding is unavailable")
            projected = inspect_values(record, source, manifest.descriptor.input_schema)
            result = DebugStepInputInspection(
                session_id=record.session.session_id,
                workflow_id=record.session.workflow_id,
                source_revision=record.session.source_revision,
                definition_digest=record.session.definition_digest,
                node_id=node_id,
                activity_ref=reference,
                values=projected.values,
                redacted_paths=projected.redacted_paths,
                truncated=projected.truncated,
            )
            if len(result.model_dump_json().encode("utf-8")) > MAX_RESPONSE_BYTES:
                result = result.model_copy(
                    update={"values": {}, "redacted_paths": ("",), "truncated": True}
                )
            return result
        except PermissionError:
            raise
        except (
            OSError,
            RuntimeError,
            sqlite3.Error,
            ValidationError,
            ValueError,
            TypeError,
            RecursionError,
            OverflowError,
            VersioningError,
            CatalogError,
        ):
            raise DebugError("unavailable", "Debug step input inspection is unavailable") from None

    async def inspect_output(
        self, scope: Scope, project_id: str, session_id: str, node_id: str
    ) -> DebugOutputInspection:
        """Project one completed output using its digest-bound activity schema."""
        try:
            record = self._record(scope, project_id, session_id)
            try:
                TypeAdapter(Identifier).validate_python(node_id, strict=True)
            except ValidationError:
                raise DebugError("invalid_request", "Invalid debug node identifier") from None
            workflow = self._source_workflow(scope, project_id, record)
            plan = graph_service.graph_plan(record)
            if plan is not None:
                return await self._graph_output(record, plan, workflow, node_id)
            node = next((item for item in workflow.nodes if item.node_id == node_id), None)
            if node is None:
                raise DebugError("not_found", "Debug node was not found")
            if node.kind != "activity" or node.activity_ref is None:
                raise DebugError("conflict", "Debug node has no activity output")
            reference = node.activity_ref
            assert isinstance(record.plan, ExecutionPlan)
            step = next((item for item in record.plan.steps if item.node_id == node_id), None)
            if step is None or (
                step.kind,
                step.activity_id,
                step.activity_version,
                step.artifact_digest,
            ) != ("activity", reference.activity_id, reference.version, reference.artifact_digest):
                raise DebugError("unavailable", "Debug activity binding is unavailable")
            if self.catalog is None:
                raise DebugError("unavailable", "Debug output schema is unavailable")
            entry = self.catalog.get(scope, reference)
            if (
                not isinstance(entry, CatalogEntry)
                or entry.scope != scope
                or entry.reference != reference
                or type(entry.manifest_json) is not str
                or len(entry.manifest_json.encode("utf-8")) > 262144
            ):
                raise DebugError("unavailable", "Debug output schema binding is unavailable")
            manifest = ActivityManifest.model_validate_json(entry.manifest_json)
            if (
                manifest.descriptor.activity_ref != reference
                or bundle_digest(manifest) != reference.artifact_digest
            ):
                raise DebugError("unavailable", "Debug output schema binding is unavailable")
            if not callable(getattr(self.runtime, "step_output", None)):
                raise DebugError("unavailable", "Debug output runtime is unavailable")
            assert record.session.temporal_run_id is not None
            output = await self.runtime.step_output(
                record.placement,
                record.session.execution_id,
                record.session.temporal_run_id,
                node_id,
            )
            if (
                not isinstance(output, DebugStepOutput)
                or not isinstance(output.snapshot, Snapshot)
                or output.node_id != node_id
                or node_id not in output.snapshot.completed_nodes
                or type(output.output_json) is not str
                or len(output.output_json.encode("utf-8")) > 65536
            ):
                raise DebugError("unavailable", "Debug output binding is unavailable")
            self._snapshot(record, output.snapshot)
            projected = inspect_values(
                record, self._output_object(output.output_json), manifest.descriptor.output_schema
            )
            result = DebugOutputInspection(
                session_id=record.session.session_id,
                workflow_id=record.session.workflow_id,
                source_revision=record.session.source_revision,
                definition_digest=record.session.definition_digest,
                node_id=node_id,
                activity_ref=reference,
                values=projected.values,
                redacted_paths=projected.redacted_paths,
                truncated=projected.truncated,
            )
            if len(result.model_dump_json().encode("utf-8")) > MAX_RESPONSE_BYTES:
                result = result.model_copy(
                    update={"values": {}, "redacted_paths": ("",), "truncated": True}
                )
            return result
        except PermissionError:
            raise
        except (
            OSError,
            RuntimeError,
            sqlite3.Error,
            ValidationError,
            ValueError,
            TypeError,
            RecursionError,
            OverflowError,
            VersioningError,
            CatalogError,
        ):
            raise DebugError("unavailable", "Debug output inspection is unavailable") from None

    @staticmethod
    def _bounded[T: (DebugStepInputInspection, DebugOutputInspection)](
        model: type[T],
        record: DebugRecord,
        node_id: str,
        reference: ActivityRef,
        source: dict[str, JsonValue],
        schema: DataSchema,
    ) -> T:
        projected = inspect_values(record, source, schema)
        result = model(
            session_id=record.session.session_id,
            workflow_id=record.session.workflow_id,
            source_revision=record.session.source_revision,
            definition_digest=record.session.definition_digest,
            node_id=node_id,
            activity_ref=reference,
            values=projected.values,
            redacted_paths=projected.redacted_paths,
            truncated=projected.truncated,
        )
        if len(result.model_dump_json().encode("utf-8")) > MAX_RESPONSE_BYTES:
            result = result.model_copy(
                update={"values": {}, "redacted_paths": ("",), "truncated": True}
            )
        return result

    async def _graph_output(
        self, record: DebugRecord, plan: GraphPlan, workflow: WorkflowDefinition, node_id: str
    ) -> DebugOutputInspection:
        step = graph_service.http_step(plan, workflow, node_id)
        assert step.activity_ref is not None and record.session.temporal_run_id is not None
        if not callable(getattr(self.runtime, "step_output", None)):
            raise DebugError("unavailable", "Debug output runtime is unavailable")
        output = await self.runtime.step_output(
            record.placement, record.session.execution_id, record.session.temporal_run_id, node_id
        )
        if (
            not isinstance(output, DebugStepOutput)
            or not isinstance(output.snapshot, Snapshot)
            or output.node_id != node_id
            or node_id not in output.snapshot.completed_nodes
            or type(output.output_json) is not str
            or len(output.output_json.encode("utf-8")) > 65536
        ):
            raise DebugError("unavailable", "Debug output binding is unavailable")
        self._snapshot(record, output.snapshot)
        graph_service.check_snapshot(plan, output.snapshot)
        source, schema = graph_service.http_output(output.output_json)
        return self._bounded(
            DebugOutputInspection, record, node_id, step.activity_ref, source, schema
        )

    async def inspect_route(
        self, scope: Scope, project_id: str, session_id: str, node_id: str
    ) -> DecisionRouteInspection:
        """Report the port and rule a completed `graph.v1` decision took; never evaluates."""
        try:
            record = self._record(scope, project_id, session_id)
            try:
                TypeAdapter(Identifier).validate_python(node_id, strict=True)
            except ValidationError:
                raise DebugError("invalid_request", "Invalid debug node identifier") from None
            plan = graph_service.graph_plan(record)
            if plan is None or plan.binding.runtime_version != GRAPH_RUNTIME_VERSION:
                raise DebugError("conflict", "Route inspection requires a graph.v1 session")
            workflow = self._source_workflow(scope, project_id, record)
            step = graph_service.decision_step(plan, workflow, node_id)
            assert record.session.temporal_run_id is not None
            route = await self._graph_runtime().decision_route(
                record.placement,
                record.session.execution_id,
                record.session.temporal_run_id,
                node_id,
            )
            if isinstance(getattr(route, "snapshot", None), Snapshot):
                self._snapshot(record, route.snapshot)
            return graph_service.route_inspection(record, plan, step, route)
        except PermissionError:
            raise
        except (
            OSError,
            RuntimeError,
            sqlite3.Error,
            ValidationError,
            ValueError,
            TypeError,
            RecursionError,
            OverflowError,
            VersioningError,
        ):
            raise DebugError("unavailable", "Decision route inspection is unavailable") from None
