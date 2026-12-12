"""Frozen `graph.v1` MVP slice contracts (ADR 0073).

Data shapes, closed vocabularies, pure helpers and typing protocols only. Nothing here
interprets a graph, validates a whole project, dispatches an activity or touches Temporal.
The `proof.v1` plan, step and fingerprint bytes are unchanged by this module.
"""

import hashlib
import json
import re
from collections.abc import Iterable
from typing import Annotated, Literal, Protocol, get_args

from pydantic import (
    Field,
    JsonValue,
    SerializerFunctionWrapHandler,
    model_serializer,
    model_validator,
)

from nexusflow.contracts.models import (
    ActivityRef,
    Contract,
    Digest,
    Identifier,
    Scope,
    WorkflowDefinition,
)

PROOF_RUNTIME_VERSION = "proof.v1"
GRAPH_RUNTIME_VERSION = "graph.v1"
RuntimeVersion = Literal["proof.v1", "graph.v1"]
RUNTIME_VERSIONS: tuple[str, ...] = get_args(RuntimeVersion)

# Registered Temporal workflow types. `proof.v1` keeps its name from ProofWorkflow.
WORKFLOW_TYPES: dict[str, str] = {
    "proof.v1": "NexusFlowProofV1",
    "graph.v1": "NexusFlowGraphV1",
}

# Every non-test module that hard-codes `proof.v1`, `NexusFlowProofV1` or `ProofWorkflow`,
# mapped to the routing role the graph.v1 slice must give it. A contract test scans the source
# tree and fails when this inventory and the code disagree, so a new site cannot be missed.
PROOF_V1_ROUTING_SITES: dict[str, str] = {
    "apps/api_backend.py": "snapshot-query-route",
    "apps/local_runtime.py": "worker-registration",
    "modules/connectors/temporal_email_policy.py": "activity-workflow-policy",
    "modules/connectors/temporal_http_policy.py": "activity-workflow-policy",
    "modules/connectors/temporal_mock_policy.py": "activity-workflow-policy",
    "modules/designer_debugger/service.py": "debug-session-route",
    "modules/designer_debugger/temporal.py": "debug-handler-route",
    "modules/durable_runtime/preflight.py": "compile-route",
    "modules/durable_runtime/task_creation.py": "task-activity-guard",
    "modules/durable_runtime/temporal_starts.py": "start-route",
    "modules/durable_runtime/types.py": "binding-default",
    "modules/durable_runtime/workflow.py": "workflow-guard",
    "modules/package_promotion/materialization_types.py": "package-literal-deferred",
    "modules/package_promotion/package_format.py": "package-literal-deferred",
    "modules/package_promotion/types.py": "activation-binding",
}
GRAPH_HTTP_ACTIVITY_TYPE = "nexusflow.graph.http_mock"
GRAPH_TASK_CREATION_ACTIVITY_TYPE = "nexusflow.tasks.create"
GRAPH_PROGRESS_QUERY = "node_progress"

# Authoring/wire limits for the slice (the browser limits of docs/mvp-dev-loop.md).
GRAPH_MAX_NODES = 50
GRAPH_MAX_EDGES = 200
GRAPH_MIN_BRANCHES = 2
GRAPH_MAX_BRANCHES = 8
GRAPH_MAX_RULES = 8
GRAPH_MAX_IN_VALUES = 16
GRAPH_MAX_INPUT_BYTES = 65536
GRAPH_MAX_PLAN_BYTES = 262144

GraphNodeKind = Literal["start", "activity", "decision", "parallel", "join", "approval", "end"]
GRAPH_NODE_KINDS: tuple[str, ...] = get_args(GraphNodeKind)
# Wire kinds the foundation accepts that graph.v1 rejects with `unsupported_kind`.
GRAPH_REJECTED_KINDS: tuple[str, ...] = ("loop", "child_workflow", "wait", "set_data", "fail")
# Steps that cross a debug gate; fork/join are structural and emit events only.
GRAPH_GATED_KINDS: tuple[str, ...] = ("activity", "approval", "decision")

# Built-in HTTP JSON descriptor identity. The digest is the content digest of the canonical
# `http-json-activity-contract` metadata; a contract test pins it to
# `http_json_activity_descriptor().activity_ref`, so any descriptor drift fails loudly.
HTTP_JSON_ACTIVITY_REF = ActivityRef(
    activity_id="nexus.http.json",
    version="1.0.0",
    artifact_digest="sha256:fd1e7307dff1a791a095e58d9014110e4bf52fd40e4829da835f00f04227be82",
)
HTTP_JSON_CAPABILITY = "connector.http.json.v1"
HTTP_JSON_CONNECTOR_TYPE = "http"

# Closed located-error vocabulary for graph.v1 authoring validation and activation preflight.
# Existing foundation/graph codes are reused where they already exist.
GraphIssueCode = Literal[
    "unsupported_kind",
    "unsupported_error_routes",
    "unsupported_activity",
    "unsupported_execution_mode",
    "unmanaged_approval",
    "invalid_http_input",
    "invalid_decision_rule",
    "invalid_decision_operand",
    "missing_default_branch",
    "invalid_parallel",
    "nested_parallel",
    "unmatched_parallel",
    "unstructured_parallel",
    "unmatched_join",
    "invalid_split",
]
GRAPH_ISSUE_CODES: tuple[str, ...] = get_args(GraphIssueCode)

_POINTER = re.compile(r"^(/([^/~]|~[01])*){1,8}$")
Scalar = Annotated[str, Field(max_length=256)] | int | float | bool
Operator = Literal["eq", "ne", "gt", "gte", "lt", "lte", "in"]
ORDERING_OPERATORS: tuple[str, ...] = ("gt", "gte", "lt", "lte")


class InputOperand(Contract):
    """Object-only JSON Pointer into the workflow input; the empty pointer is rejected."""

    kind: Literal["input"]
    pointer: Annotated[str, Field(max_length=256, pattern=_POINTER.pattern)]


class StatusCodeOperand(Contract):
    """`status_code` of a built-in HTTP node's status-only output."""

    kind: Literal["status_code"]
    node_id: Identifier


class ApprovalOutcomeOperand(Contract):
    """`approved` or `rejected`; requires the approval to use `on_reject: continue`."""

    kind: Literal["approval_outcome"]
    node_id: Identifier


Operand = Annotated[
    InputOperand | StatusCodeOperand | ApprovalOutcomeOperand, Field(discriminator="kind")
]


class Condition(Contract):
    left: Operand
    op: Operator
    right: (
        Scalar | Annotated[tuple[Scalar, ...], Field(min_length=1, max_length=GRAPH_MAX_IN_VALUES)]
    )

    @model_validator(mode="after")
    def operator_shape(self) -> "Condition":
        if (self.op == "in") != isinstance(self.right, tuple):
            raise ValueError("Operator `in` takes a literal list; others take one literal")
        values = self.right if isinstance(self.right, tuple) else (self.right,)
        if self.op in ORDERING_OPERATORS and any(
            isinstance(value, bool) or not isinstance(value, int | float) for value in values
        ):
            raise ValueError("Ordering operators take numbers")
        return self


class DecisionRule(Contract):
    port: Identifier
    when: Condition


class DecisionConfig(Contract):
    """`input_mapping` of a `decision` node: ordered rules plus a mandatory default port."""

    rules: Annotated[tuple[DecisionRule, ...], Field(min_length=1, max_length=GRAPH_MAX_RULES)]
    default_port: Identifier

    @model_validator(mode="after")
    def distinct_ports(self) -> "DecisionConfig":
        ports = [rule.port for rule in self.rules]
        if len(set(ports)) != len(ports) or self.default_port in ports:
            raise ValueError("Rule ports and the default port must be distinct")
        return self


class HttpNodeInput(Contract):
    """`input_mapping` of the built-in HTTP node: literal, secret-free, mock-only.

    Field names equal `HTTPJSONActivityInput`; the contract is its mock-mode subset. Path and
    body structural/byte limits are enforced by the backend model (`HTTPJSONActivityInput`).
    """

    connection_id: Identifier
    connection_revision: Identifier
    execution_mode: Literal["mock"]
    fixture_digest: Digest
    method: Literal["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"] = "GET"
    path: Annotated[str, Field(min_length=1, max_length=4096, pattern=r"^/([^/].*)?$")]
    json_body: dict[str, JsonValue] | None = None

    @model_validator(mode="after")
    def body_method(self) -> "HttpNodeInput":
        if self.method in {"GET", "HEAD"} and self.json_body is not None:
            raise ValueError("GET and HEAD do not support a JSON body")
        return self


class HttpNodeOutput(Contract):
    """Status-only result (identical to `HTTPJSONActivityOutput`)."""

    operation_id: Identifier
    status_code: Annotated[int, Field(ge=200, le=599)]
    execution_mode: Literal["mock"]


class ApprovalNodeInput(Contract):
    """`input_mapping` of an approval: a managed `human_task` is mandatory in graph.v1."""

    human_task: dict[str, JsonValue]
    on_reject: Literal["fail", "continue"] = "fail"


class EmptyNodeInput(Contract):
    """`start`, `end`, `parallel` and `join` carry no configuration."""


NODE_CONFIG_MODELS: dict[str, type[Contract]] = {
    "start": EmptyNodeInput,
    "end": EmptyNodeInput,
    "parallel": EmptyNodeInput,
    "join": EmptyNodeInput,
    "decision": DecisionConfig,
    "activity": HttpNodeInput,
    "approval": ApprovalNodeInput,
}


def parse_node_config(kind: str, input_mapping: dict[str, JsonValue]) -> Contract:
    """Parse one node's `input_mapping` or raise pydantic `ValidationError`/`KeyError`."""
    model = NODE_CONFIG_MODELS[kind]
    return model.model_validate_json(json.dumps(input_mapping, allow_nan=False))


class GraphReleaseBinding(Contract):
    """Field-for-field mirror of the `ReleaseBinding` dataclass with a pinned version."""

    organization_id: Identifier
    environment_id: Identifier
    release_id: Identifier
    release_digest: Digest
    configuration_revision: Identifier
    runtime_version: Literal["graph.v1"]
    binding_revision_id: Identifier | None = None

    @model_serializer(mode="wrap")
    def serialize(self, handler: SerializerFunctionWrapHandler):  # type: ignore[no-untyped-def]
        # Omit absent pins so graph.v1 journal digests stay stable (ADR 0083).
        result: dict[str, object] = handler(self)
        if self.binding_revision_id is None:
            result.pop("binding_revision_id", None)
        return result


class GraphRoute(Contract):
    port: Identifier
    target_node_id: Identifier
    target_port: Identifier


class BranchPlan(Contract):
    branch_id: Identifier
    port: Identifier
    entry_node_id: Identifier


class ForkPlan(Contract):
    join_node_id: Identifier
    branches: Annotated[
        tuple[BranchPlan, ...], Field(min_length=GRAPH_MIN_BRANCHES, max_length=GRAPH_MAX_BRANCHES)
    ]


class JoinPlan(Contract):
    fork_node_id: Identifier
    policy: Literal["all"]
    branch_ids: Annotated[
        tuple[Identifier, ...],
        Field(min_length=GRAPH_MIN_BRANCHES, max_length=GRAPH_MAX_BRANCHES),
    ]


class ApprovalPlan(Contract):
    """`task_approval_json` is the canonical `proof.v1` managed-task configuration string."""

    task_approval_json: Annotated[str, Field(min_length=2, max_length=65536)]
    on_reject: Literal["fail", "continue"]


class GraphStep(Contract):
    node_id: Identifier
    kind: GraphNodeKind
    # Fork branch membership: () outside a fork, (branch_id,) inside a branch (depth 1).
    branch_path: Annotated[tuple[Identifier, ...], Field(max_length=1)]
    routes: Annotated[
        tuple[GraphRoute, ...], Field(max_length=GRAPH_MAX_BRANCHES + GRAPH_MAX_RULES)
    ]
    activity_ref: ActivityRef | None = None
    http: HttpNodeInput | None = None
    decision: DecisionConfig | None = None
    fork: ForkPlan | None = None
    join: JoinPlan | None = None
    approval: ApprovalPlan | None = None
    timeout_seconds: Annotated[int, Field(gt=0, le=86400)] = 30
    maximum_attempts: Annotated[int, Field(ge=1, le=100)] = 1

    @model_validator(mode="after")
    def kind_detail(self) -> "GraphStep":
        details = {
            "activity": (self.activity_ref, self.http),
            "decision": (self.decision,),
            "parallel": (self.fork,),
            "join": (self.join,),
            "approval": (self.approval,),
        }
        for kind, values in details.items():
            present = all(value is not None for value in values)
            absent = all(value is None for value in values)
            if (self.kind == kind and not present) or (self.kind != kind and not absent):
                raise ValueError("Step detail must match the step kind")
        if self.activity_ref is not None and self.activity_ref != HTTP_JSON_ACTIVITY_REF:
            raise ValueError("Only the built-in HTTP JSON descriptor is supported")
        ports = [route.port for route in self.routes]
        if len(set(ports)) != len(ports):
            raise ValueError("Route ports must be unique")
        if (self.kind == "end") != (not self.routes):
            raise ValueError("Only end steps have no routes")
        if self.decision is not None and set(ports) != {
            *(rule.port for rule in self.decision.rules),
            self.decision.default_port,
        }:
            raise ValueError("Decision routes must equal rule ports plus the default port")
        if self.fork is not None and set(ports) != {branch.port for branch in self.fork.branches}:
            raise ValueError("Fork routes must equal its branch ports")
        return self


class GraphPlan(Contract):
    """Canonical host-side plan; the Temporal start argument is its canonical JSON string."""

    runtime_version: Literal["graph.v1"]
    binding: GraphReleaseBinding
    workflow_id: Identifier
    definition_digest: Digest
    start_node_id: Identifier
    steps: Annotated[tuple[GraphStep, ...], Field(min_length=2, max_length=GRAPH_MAX_NODES)]
    input_json: Annotated[str, Field(max_length=GRAPH_MAX_INPUT_BYTES)]
    debug: bool = False
    breakpoints: Annotated[tuple[Identifier, ...], Field(max_length=100)] = ()

    @model_validator(mode="after")
    def consistent(self) -> "GraphPlan":
        ids = [step.node_id for step in self.steps]
        if ids != sorted(set(ids)):
            raise ValueError("Steps must be unique and sorted by node ID")
        by_id = {step.node_id: step for step in self.steps}
        if self.binding.runtime_version != self.runtime_version:
            raise ValueError("Binding runtime version must match the plan")
        start = by_id.get(self.start_node_id)
        if start is None or start.kind != "start":
            raise ValueError("Plan requires one start step")
        if sum(step.kind == "start" for step in self.steps) != 1:
            raise ValueError("Plan requires exactly one start step")
        branch_ids: set[str] = set()
        for step in self.steps:
            for route in step.routes:
                if route.target_node_id not in by_id:
                    raise ValueError("Route target is not a step")
            if step.fork is not None:
                join = by_id.get(step.fork.join_node_id)
                expected = tuple(branch.branch_id for branch in step.fork.branches)
                if (
                    join is None
                    or join.join is None
                    or join.join.fork_node_id != step.node_id
                    or join.join.branch_ids != expected
                    or expected != tuple(f"{step.node_id}.{b.port}" for b in step.fork.branches)
                    or {b.port: b.entry_node_id for b in step.fork.branches}
                    != {route.port: route.target_node_id for route in step.routes}
                ):
                    raise ValueError("Fork and join must pair exactly")
                branch_ids.update(expected)
            if step.join is not None:
                fork = by_id.get(step.join.fork_node_id)
                if fork is None or fork.fork is None or fork.fork.join_node_id != step.node_id:
                    raise ValueError("Join must pair with its fork")
        if any(branch not in branch_ids for step in self.steps for branch in step.branch_path):
            raise ValueError("Branch path references an unknown branch")
        if self.debug and self.binding.environment_id != "dev":
            raise ValueError("Debug runs are restricted to Dev")
        gated = {step.node_id for step in self.steps if step.kind in GRAPH_GATED_KINDS}
        if self.breakpoints and not self.debug:
            raise ValueError("Breakpoints require debug mode")
        if any(node_id not in gated for node_id in self.breakpoints):
            raise ValueError("Breakpoints must reference gated steps")
        return self


class ReleaseBindingLike(Protocol):
    """Structural type of `durable_runtime.types.ReleaseBinding` (a frozen dataclass)."""

    @property
    def organization_id(self) -> str: ...
    @property
    def environment_id(self) -> str: ...
    @property
    def release_id(self) -> str: ...
    @property
    def release_digest(self) -> str: ...
    @property
    def configuration_revision(self) -> str: ...
    @property
    def runtime_version(self) -> str: ...
    @property
    def binding_revision_id(self) -> str | None: ...


class GraphPlanCompiler(Protocol):
    """Signature of `graph_preflight.compile_graph_plan` (same arguments as `compile_plan`).

    Raises `PermissionError` for scope/debug-environment mismatches and `PlanError` with a
    fixed message otherwise; never starts a workflow and never performs I/O.
    """

    def __call__(
        self,
        definition_json: str,
        binding: ReleaseBindingLike,
        authorized_scope: Scope,
        *,
        inputs: dict[str, JsonValue] | None = None,
        debug: bool = False,
        breakpoints: tuple[str, ...] = (),
    ) -> GraphPlan: ...


class GraphStructureValidator(Protocol):
    """Signature of `graph_preflight.validate_graph_plan_structure` (activation-only)."""

    def __call__(
        self, definition_json: str, binding: ReleaseBindingLike, authorized_scope: Scope
    ) -> None: ...


GRAPH_PREFLIGHT_MODULE = "nexusflow.modules.durable_runtime.graph_preflight"
GRAPH_COMPILER_NAMES = (
    "compile_graph_plan",
    "validate_graph_plan_structure",
    "compile_release_plan",
)
GRAPH_REQUIRED_CAPABILITIES: tuple[str, ...] = (HTTP_JSON_CAPABILITY,)


def workflow_definition_digest(definition: WorkflowDefinition) -> str:
    """Digest rule shared by `proof.v1` and `graph.v1` (identical to `compile_plan`)."""
    canonical = json.dumps(
        definition.model_dump(mode="json"), sort_keys=True, separators=(",", ":"), allow_nan=False
    )
    return "sha256:" + hashlib.sha256(canonical.encode()).hexdigest()


def canonical_graph_plan_json(plan: GraphPlan) -> str:
    """The exact string passed to Temporal and fingerprinted by the start journal."""
    canonical = json.dumps(
        plan.model_dump(mode="json"), sort_keys=True, separators=(",", ":"), allow_nan=False
    )
    if len(canonical.encode()) > GRAPH_MAX_PLAN_BYTES:
        raise ValueError("Plan exceeds the graph.v1 payload limit")
    return canonical


def graph_plan_digest(plan: GraphPlan) -> str:
    return "sha256:" + hashlib.sha256(canonical_graph_plan_json(plan).encode()).hexdigest()


def graph_operation_id(execution_id: str, node_id: str) -> str:
    """`ActivityCall.operation_id` input (equal to the `proof.v1` rule).

    The HTTP result's own `operation_id` is the connector policy's `http-<sha256>` derivation.
    """
    return f"{execution_id}:{node_id}"


def serialized_frontier(ready: Iterable[str]) -> tuple[str, ...]:
    """Debug frontier: ready, not-yet-started gated nodes in canonical node-id order."""
    return tuple(sorted(set(ready)))


def command_node_id(frontier: Iterable[str], in_flight: Iterable[str]) -> str:
    """Node a debug command must name: frontier head, else first in-flight node, else empty."""
    ordered = serialized_frontier(frontier) or serialized_frontier(in_flight)
    return ordered[0] if ordered else ""


# --- Run progress (payload-free) ------------------------------------------------------

NodeProgressState = Literal[
    "pending", "running", "waiting_approval", "completed", "failed", "skipped"
]
SkipReason = Literal["route_not_taken", "branch_cancelled", "run_failed"]
ProgressRunState = Literal[
    "dispatch_pending", "running", "waiting_approval", "completed", "failed", "cancelled"
]
PROGRESS_ROUTE = "/projects/{project_id}/executions/{execution_id}/progress"
PROGRESS_PERMISSION = "run.read"
PROGRESS_MAX_BYTES = 16384


class NodeProgress(Contract):
    node_id: Identifier
    state: NodeProgressState
    branch_path: Annotated[tuple[Identifier, ...], Field(max_length=1)]
    # Decision port taken; set only on a completed decision node.
    route_port: Identifier | None = None
    # Set only on skipped nodes.
    skip_reason: SkipReason | None = None

    @model_validator(mode="after")
    def reason_state(self) -> "NodeProgress":
        if (self.skip_reason is not None) != (self.state == "skipped"):
            raise ValueError("Only skipped nodes carry a skip reason")
        if self.route_port is not None and self.state != "completed":
            raise ValueError("Only completed nodes carry a route")
        return self


class ExecutionProgress(Contract):
    execution_id: Identifier
    release_id: Identifier
    definition_digest: Digest
    runtime_version: Literal["graph.v1"]
    run_state: ProgressRunState
    revision: Annotated[int, Field(ge=0, lt=2**63)]
    nodes: Annotated[tuple[NodeProgress, ...], Field(max_length=GRAPH_MAX_NODES)]

    @model_validator(mode="after")
    def sorted_nodes(self) -> "ExecutionProgress":
        ids = [node.node_id for node in self.nodes]
        if ids != sorted(set(ids)):
            raise ValueError("Progress nodes must be unique and sorted by node ID")
        return self


# --- Debug additions ------------------------------------------------------------------

GraphDebugEventKind = Literal[
    "step_started",
    "paused",
    "waiting",
    "step_completed",
    "command_accepted",
    "completed",
    "failed",
    "cancelled",
    "decision_routed",
    "fork_started",
    "join_completed",
]
GRAPH_DEBUG_ADDED_EVENT_KINDS: tuple[str, ...] = (
    "decision_routed",
    "fork_started",
    "join_completed",
)
GraphDebugEventState = Literal[
    "starting",
    "running",
    "paused",
    "waiting_timer",
    "waiting_approval",
    "creating_task",
    "completed",
    "failed",
    "cancelling",
    "cancelled",
]
GRAPH_DEBUG_FRONTIER_ORDER = "node_id_ascending"
GRAPH_DEBUG_ROUTE_INSPECTION_ROUTE = (
    "/projects/{project_id}/debug-sessions/{session_id}/steps/{node_id}/route"
)


class GraphDebugEvent(Contract):
    """Superset of `DebugEvent`; served only for `graph.v1` sessions. Payload-free."""

    sequence: Annotated[int, Field(ge=1, lt=2**63)]
    kind: GraphDebugEventKind
    node_id: Identifier | None
    state: GraphDebugEventState
    revision: Annotated[int, Field(ge=0, lt=2**63)]
    branch_path: Annotated[tuple[Identifier, ...], Field(max_length=1)]
    # Decision port for `decision_routed`; null otherwise.
    port: Identifier | None = None


class GraphDebugEvents(Contract):
    session_id: Identifier
    events: Annotated[tuple[GraphDebugEvent, ...], Field(max_length=25)]
    earliest_sequence: Annotated[int, Field(ge=0, lt=2**63)]
    latest_sequence: Annotated[int, Field(ge=0, lt=2**63)]
    next_after: Annotated[int, Field(ge=0, lt=2**63)]
    has_more: bool
    gap: bool


class GraphDebugFrontier(Contract):
    """Added as top-level `frontier` to a `graph.v1` debug status and reconnect response."""

    order: Literal["node_id_ascending"]
    # Node a debug command must name now (`Snapshot.node_id`); empty when nothing is pending.
    next_node_id: Annotated[str, Field(max_length=128)]
    queued: Annotated[tuple[Identifier, ...], Field(max_length=GRAPH_MAX_BRANCHES)]
    in_flight: Annotated[tuple[Identifier, ...], Field(max_length=GRAPH_MAX_BRANCHES)]

    @model_validator(mode="after")
    def canonical_order(self) -> "GraphDebugFrontier":
        if self.queued != serialized_frontier(self.queued) or self.in_flight != (
            serialized_frontier(self.in_flight)
        ):
            raise ValueError("Frontier lists must be unique and in node-id order")
        if self.next_node_id != command_node_id(self.queued, self.in_flight):
            raise ValueError("next_node_id must be the frontier head, else the first in-flight")
        return self


class DecisionRouteInspection(Contract):
    """Route a completed decision took; `rule_index` is null when the default port was used."""

    session_id: Identifier
    node_id: Identifier
    port: Identifier
    rule_index: Annotated[int, Field(ge=0, lt=GRAPH_MAX_RULES)] | None


GRAPH_CONTRACTS: dict[str, type[Contract]] = {
    "graph-plan": GraphPlan,
    "graph-node-http": HttpNodeInput,
    "graph-node-decision": DecisionConfig,
    "graph-node-approval": ApprovalNodeInput,
    "graph-execution-progress": ExecutionProgress,
    "graph-debug-events": GraphDebugEvents,
    "graph-debug-frontier": GraphDebugFrontier,
    "graph-decision-route-inspection": DecisionRouteInspection,
}
