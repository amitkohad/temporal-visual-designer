"""Validation that binds `graph.v1` runtime reads to the frozen debug plan (DB-T02o)."""

import copy
from typing import Any, get_args

from pydantic import JsonValue

from nexusflow.contracts.graph import (
    GRAPH_GATED_KINDS,
    HTTP_JSON_ACTIVITY_REF,
    DecisionRouteInspection,
    GraphDebugEvent,
    GraphDebugEventState,
    GraphDebugFrontier,
    GraphPlan,
    GraphStep,
    HttpNodeOutput,
    command_node_id,
    parse_node_config,
)
from nexusflow.contracts.models import DataSchema, WorkflowDefinition
from nexusflow.modules.connectors.activity_descriptor import http_json_activity_descriptor
from nexusflow.modules.designer_debugger.graph_types import GraphDebugEventPage
from nexusflow.modules.designer_debugger.inspection import MAX_RESPONSE_BYTES
from nexusflow.modules.designer_debugger.types import DebugError, DebugRecord
from nexusflow.modules.durable_runtime.graph_debug import (
    GraphDebugEventBatch,
    GraphDecisionRoute,
    GraphFrontierState,
)
from nexusflow.modules.durable_runtime.types import DEBUG_EVENT_RETENTION, Snapshot


def graph_plan(record: DebugRecord) -> GraphPlan | None:
    return record.plan if isinstance(record.plan, GraphPlan) else None


def _steps(plan: GraphPlan) -> dict[str, GraphStep]:
    return {step.node_id: step for step in plan.steps}


def gated_nodes(plan: GraphPlan) -> set[str]:
    return {step.node_id for step in plan.steps if step.kind in GRAPH_GATED_KINDS}


def check_snapshot(plan: GraphPlan, snapshot: Snapshot) -> None:
    """Reject a snapshot that cannot describe a run of exactly this graph."""
    steps = _steps(plan)
    completed = snapshot.completed_nodes
    if (
        type(snapshot.revision) is not int
        or not 0 <= snapshot.revision < 2**63
        or snapshot.state not in get_args(GraphDebugEventState)
        or type(snapshot.node_id) is not str
        or (snapshot.node_id != "" and snapshot.node_id not in steps)
        or type(completed) is not tuple
        or any(type(node) is not str or node not in steps for node in completed)
        or completed != tuple(sorted(set(completed)))
        or (snapshot.state == "starting" and completed != ())
        or (completed != () and plan.start_node_id not in completed)
    ):
        raise DebugError("unavailable", "Debug runtime snapshot is invalid")
    if snapshot.state == "completed" and (
        snapshot.node_id not in completed or steps[snapshot.node_id].kind != "end"
    ):
        raise DebugError("unavailable", "Debug runtime completion is invalid")


def frontier(plan: GraphPlan, state: object, snapshot: Snapshot) -> GraphDebugFrontier:
    """Validate the serialized frontier against gated steps and the snapshot position."""
    if not isinstance(state, GraphFrontierState):
        raise DebugError("unavailable", "Debug frontier is invalid")
    gated = gated_nodes(plan)
    result = GraphDebugFrontier(
        order=state.order,  # type: ignore[arg-type]
        next_node_id=state.next_node_id,
        queued=state.queued,
        in_flight=state.in_flight,
    )
    pending = set(result.queued) | set(result.in_flight)
    if (
        not pending <= gated
        or set(result.queued) & set(result.in_flight)
        or pending & set(snapshot.completed_nodes)
        or result.next_node_id != command_node_id(result.queued, result.in_flight)
        or (result.next_node_id and result.next_node_id != snapshot.node_id)
        or (snapshot.state == "paused" and result.next_node_id not in result.queued)
        or (snapshot.state in {"completed", "failed", "cancelled"} and pending)
    ):
        raise DebugError("unavailable", "Debug frontier binding is invalid")
    return result


def event_page(
    record: DebugRecord, plan: GraphPlan, batch: object, after: int, limit: int
) -> GraphDebugEventPage:
    if (
        not isinstance(batch, GraphDebugEventBatch)
        or not isinstance(batch.snapshot, Snapshot)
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
    check_snapshot(plan, batch.snapshot)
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
    steps = _steps(plan)
    events: list[GraphDebugEvent] = []
    previous_revision = 0
    for index, event in enumerate(batch.events):
        parsed = GraphDebugEvent(
            sequence=event.sequence,
            kind=event.kind,  # type: ignore[arg-type]
            node_id=event.node_id,
            state=event.state,  # type: ignore[arg-type]
            revision=event.revision,
            branch_path=event.branch_path,
            port=event.port,
        )
        step = steps.get(parsed.node_id) if parsed.node_id is not None else None
        ports = (
            {route.port for route in step.routes}
            if step is not None and step.kind == "decision"
            else set()
        )
        if (
            parsed.sequence != start + index
            or parsed.revision < previous_revision
            or parsed.revision > batch.snapshot.revision
            or (parsed.node_id is not None and step is None)
            or (parsed.node_id is None and parsed.kind not in {"completed", "failed", "cancelled"})
            or parsed.branch_path != (() if step is None else step.branch_path)
            or (parsed.kind == "decision_routed") != (parsed.port is not None)
            or (parsed.port is not None and parsed.port not in ports)
            or (parsed.kind == "fork_started" and (step is None or step.kind != "parallel"))
            or (parsed.kind == "join_completed" and (step is None or step.kind != "join"))
        ):
            raise DebugError("unavailable", "Debug event metadata binding is invalid")
        previous_revision = parsed.revision
        events.append(parsed)
    next_after = events[-1].sequence if events else after
    if batch.next_after != next_after or batch.has_more != (next_after < latest):
        raise DebugError("unavailable", "Debug event continuation is invalid")
    result = GraphDebugEventPage(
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


def decision_step(plan: GraphPlan, workflow: WorkflowDefinition, node_id: str) -> GraphStep:
    node = next((item for item in workflow.nodes if item.node_id == node_id), None)
    step = _steps(plan).get(node_id)
    if node is None or step is None:
        raise DebugError("not_found", "Debug node was not found")
    if node.kind != "decision" or step.kind != "decision" or step.decision is None:
        raise DebugError("conflict", "Debug node is not a decision")
    return step


def route_inspection(
    record: DebugRecord, plan: GraphPlan, step: GraphStep, route: object
) -> DecisionRouteInspection:
    """Accept only a route that the frozen decision rules could have produced."""
    if not isinstance(route, GraphDecisionRoute) or not isinstance(route.snapshot, Snapshot):
        raise DebugError("unavailable", "Decision route binding is invalid")
    check_snapshot(plan, route.snapshot)
    decision = step.decision
    assert decision is not None
    if route.node_id != step.node_id or step.node_id not in route.snapshot.completed_nodes:
        raise DebugError("unavailable", "Decision route binding is invalid")
    if route.rule_index is None:
        valid = route.port == decision.default_port
    else:
        valid = (
            type(route.rule_index) is int
            and 0 <= route.rule_index < len(decision.rules)
            and decision.rules[route.rule_index].port == route.port
        )
    if not valid or route.port not in {item.port for item in step.routes}:
        raise DebugError("unavailable", "Decision route binding is invalid")
    return DecisionRouteInspection(
        session_id=record.session.session_id,
        node_id=step.node_id,
        port=route.port,
        rule_index=route.rule_index,
    )


def http_step(plan: GraphPlan, workflow: WorkflowDefinition, node_id: str) -> GraphStep:
    """Bind a graph HTTP step to its authored node and the built-in descriptor identity."""
    node = next((item for item in workflow.nodes if item.node_id == node_id), None)
    if node is None:
        raise DebugError("not_found", "Debug node was not found")
    if node.kind != "activity" or node.activity_ref is None:
        raise DebugError("conflict", "Debug node has no activity output")
    step = _steps(plan).get(node_id)
    if (
        step is None
        or step.kind != "activity"
        or step.http is None
        or step.activity_ref != node.activity_ref
        or node.activity_ref != HTTP_JSON_ACTIVITY_REF
        or http_json_activity_descriptor().activity_ref != HTTP_JSON_ACTIVITY_REF
        or parse_node_config("activity", node.input_mapping) != step.http
    ):
        raise DebugError("unavailable", "Debug activity binding is unavailable")
    return step


def http_input(step: GraphStep) -> tuple[dict[str, JsonValue], DataSchema]:
    """The frozen literal request under the descriptor input schema (no evaluation)."""
    assert step.http is not None
    return (
        step.http.model_dump(mode="json", exclude_defaults=True),
        http_json_activity_descriptor().input_schema,
    )


def http_output(output_json: str) -> tuple[dict[str, JsonValue], DataSchema]:
    """Status-only output: the contract has exactly three public, non-payload fields."""
    parsed = HttpNodeOutput.model_validate_json(output_json)
    schema: dict[str, Any] = copy.deepcopy(http_json_activity_descriptor().output_schema)
    properties = schema.get("properties")
    if type(properties) is not dict or set(properties) != set(HttpNodeOutput.model_fields):
        raise DebugError("unavailable", "Debug output schema binding is unavailable")
    for field in properties.values():
        field["x-nexusflow-inspect"] = True
    return parsed.model_dump(mode="json"), schema
