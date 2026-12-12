"""Host-side compilation of `graph.v1` workflows into the frozen `GraphPlan` (RT-T03q, ADR 0073).

A separate module from `preflight`: `compile_plan` is untouched and keeps failing closed on
decision, parallel and join. Every error carries a fixed message (no input echo);
`PermissionError` marks scope and debug-environment mismatches.
"""

import json
import re
from collections import defaultdict, deque

from jsonschema import Draft202012Validator
from jsonschema import ValidationError as SchemaValidationError
from pydantic import JsonValue, ValidationError

from nexusflow.contracts import Scope, WorkflowDefinition, validate_contract
from nexusflow.contracts.graph import (
    GRAPH_GATED_KINDS,
    GRAPH_MAX_BRANCHES,
    GRAPH_MAX_EDGES,
    GRAPH_MAX_INPUT_BYTES,
    GRAPH_MIN_BRANCHES,
    GRAPH_NODE_KINDS,
    GRAPH_RUNTIME_VERSION,
    HTTP_JSON_ACTIVITY_REF,
    ApprovalNodeInput,
    ApprovalOutcomeOperand,
    ApprovalPlan,
    BranchPlan,
    DecisionConfig,
    ForkPlan,
    GraphPlan,
    GraphReleaseBinding,
    GraphRoute,
    GraphStep,
    HttpNodeInput,
    JoinPlan,
    ReleaseBindingLike,
    StatusCodeOperand,
    canonical_graph_plan_json,
    parse_node_config,
    workflow_definition_digest,
)
from nexusflow.contracts.models import Edge, Node
from nexusflow.modules.designer_forms.form_types import FormError
from nexusflow.modules.durable_runtime.form_inputs import (
    FormInputError,
    resolve_form_inputs,
    validate_form_input_bindings,
)
from nexusflow.modules.durable_runtime.preflight import (
    MAX_DEFINITION_BYTES,
    PlanError,
    compile_plan,
)
from nexusflow.modules.durable_runtime.task_approval import parse_task_approval
from nexusflow.modules.durable_runtime.types import ExecutionPlan

_BRANCH_PORT = re.compile(r"^branch_[1-9][0-9]{0,2}$")
_BODY_KINDS = {"activity", "approval"}


def compile_graph_plan(
    definition_json: str,
    binding: ReleaseBindingLike,
    authorized_scope: Scope,
    *,
    inputs: dict[str, JsonValue] | None = None,
    debug: bool = False,
    breakpoints: tuple[str, ...] = (),
) -> GraphPlan:
    return _compile(
        definition_json,
        binding,
        authorized_scope,
        inputs=inputs,
        debug=debug,
        breakpoints=breakpoints,
        structure_only=False,
    )


def validate_graph_plan_structure(
    definition_json: str, binding: ReleaseBindingLike, authorized_scope: Scope
) -> None:
    """Activation-only validation without inventing business inputs."""
    _compile(definition_json, binding, authorized_scope, structure_only=True)


def compile_release_plan(
    definition_json: str,
    binding: ReleaseBindingLike,
    authorized_scope: Scope,
    *,
    inputs: dict[str, JsonValue] | None = None,
    debug: bool = False,
    breakpoints: tuple[str, ...] = (),
) -> ExecutionPlan | GraphPlan:
    """Route by the explicit activation runtime version; never inferred from the graph."""
    if binding.runtime_version == GRAPH_RUNTIME_VERSION:
        return compile_graph_plan(
            definition_json,
            binding,
            authorized_scope,
            inputs=inputs,
            debug=debug,
            breakpoints=breakpoints,
        )
    return compile_plan(
        definition_json,
        binding,  # type: ignore[arg-type]
        authorized_scope,
        inputs=inputs,
        debug=debug,
        breakpoints=breakpoints,
    )


class _Graph:
    """Edge indexes over one validated definition."""

    def __init__(self, definition: WorkflowDefinition) -> None:
        self.nodes: dict[str, Node] = {node.node_id: node for node in definition.nodes}
        self.out: dict[tuple[str, str], list[Edge]] = defaultdict(list)
        self.incoming: dict[str, list[Edge]] = defaultdict(list)
        for edge in definition.edges:
            self.out[(edge.source_node_id, edge.source_port)].append(edge)
            self.incoming[edge.target_node_id].append(edge)

    def target(self, node_id: str, port: str) -> Edge:
        edges = self.out[(node_id, port)]
        if len(edges) != 1:
            raise PlanError("Every output port requires exactly one connection")
        return edges[0]

    def topological(self) -> list[str]:
        indegree = {node_id: len(self.incoming[node_id]) for node_id in self.nodes}
        ready = deque(sorted(node_id for node_id, count in indegree.items() if count == 0))
        order: list[str] = []
        while ready:
            node_id = ready.popleft()
            order.append(node_id)
            for port in self.nodes[node_id].named_ports.outputs:
                for edge in self.out[(node_id, port)]:
                    indegree[edge.target_node_id] -= 1
                    if indegree[edge.target_node_id] == 0:
                        ready.append(edge.target_node_id)
        if len(order) != len(self.nodes):
            raise PlanError("Workflow graph must be acyclic")
        return order


def _check_binding(
    binding: ReleaseBindingLike, authorized_scope: Scope, debug: bool, breakpoints: tuple[str, ...]
) -> GraphReleaseBinding:
    if (binding.organization_id, binding.environment_id) != (
        authorized_scope.organization_id,
        authorized_scope.environment_id,
    ):
        raise PermissionError("Execution scope does not match the authorized scope")
    if binding.runtime_version != GRAPH_RUNTIME_VERSION:
        raise PlanError("Unsupported runtime version")
    if debug and binding.environment_id != "dev":
        raise PermissionError("Debug runs are restricted to Dev")
    if breakpoints and not debug:
        raise PlanError("Breakpoints require debug mode")
    try:
        payload: dict[str, object] = {
            "organization_id": binding.organization_id,
            "environment_id": binding.environment_id,
            "release_id": binding.release_id,
            "release_digest": binding.release_digest,
            "configuration_revision": binding.configuration_revision,
            "runtime_version": binding.runtime_version,
        }
        if binding.binding_revision_id is not None:
            payload["binding_revision_id"] = binding.binding_revision_id
        return GraphReleaseBinding.model_validate(payload, strict=True)
    except ValidationError:
        raise PlanError("Release binding is invalid") from None


def _reserved_syntax(values: list[JsonValue]) -> bool:
    pending = list(values)
    while pending:
        value = pending.pop()
        if isinstance(value, dict):
            if "$binding" in value:
                return True
            pending.extend(value.values())
        elif isinstance(value, list):
            pending.extend(value)
    return False


def _has_reference(value: JsonValue) -> bool:
    if isinstance(value, dict):
        return (
            "$ref" in value
            or "$dynamicRef" in value
            or any(_has_reference(item) for item in value.values())
        )
    return isinstance(value, list) and any(_has_reference(item) for item in value)


def _approval_plan(
    node: Node, definition: WorkflowDefinition, inputs: dict[str, JsonValue], structure_only: bool
) -> ApprovalPlan:
    try:
        config = parse_node_config("approval", node.input_mapping)
        assert isinstance(config, ApprovalNodeInput)
        human_task = config.human_task
        if set(human_task) - {"rule", "user_ids", "group_ids", "stages", "form"}:
            raise PlanError("Human task configuration contains unsupported fields")
        materialized = (
            validate_form_input_bindings(human_task, definition.input_schema)
            if structure_only
            else resolve_form_inputs(human_task, definition.input_schema, inputs)
        )
        request = parse_task_approval(json.dumps(materialized, allow_nan=False))
        encoded = json.dumps(
            request.model_dump(mode="json", exclude_none=True),
            sort_keys=True,
            separators=(",", ":"),
            allow_nan=False,
        )
        return ApprovalPlan(task_approval_json=encoded, on_reject=config.on_reject)
    except PlanError:
        raise
    except (ValueError, ValidationError, FormError, FormInputError):
        raise PlanError("Invalid human task approval configuration") from None


def _compile(
    definition_json: str,
    binding: ReleaseBindingLike,
    authorized_scope: Scope,
    *,
    inputs: dict[str, JsonValue] | None = None,
    debug: bool = False,
    breakpoints: tuple[str, ...] = (),
    structure_only: bool,
) -> GraphPlan:
    plan_binding = _check_binding(binding, authorized_scope, debug, breakpoints)
    result = validate_contract("workflow", definition_json)
    if not isinstance(result.value, WorkflowDefinition):
        raise PlanError("Invalid workflow definition")
    definition = result.value
    if (
        len(definition.nodes) > 50
        or len(definition.edges) > GRAPH_MAX_EDGES
        or len(definition.nodes) < 2
    ):
        raise PlanError("Workflow exceeds the graph size limits")
    if definition.error_routes:
        raise PlanError("Error routes are not supported by graph.v1")
    if len(definition.start_definitions) != 1:
        raise PlanError("graph.v1 supports exactly one start")
    if any(node.kind not in GRAPH_NODE_KINDS for node in definition.nodes):
        raise PlanError("Node kind is not supported by graph.v1")
    if _has_reference(definition.input_schema) or _has_reference(definition.output_schema):
        raise PlanError("Referenced data schemas are not supported by graph.v1")

    pending: list[JsonValue] = []
    for node in definition.nodes:
        mapping = dict(node.input_mapping)
        human_task = mapping.get("human_task")
        if node.kind == "approval" and isinstance(human_task, dict):
            try:
                mapping["human_task"] = validate_form_input_bindings(
                    human_task, definition.input_schema
                )
            except FormInputError:
                raise PlanError("Invalid human task form input binding") from None
        pending.append(mapping)
    if _reserved_syntax(pending):
        raise PlanError("Variable bindings are not supported by graph.v1")

    try:
        input_json = json.dumps(
            inputs if inputs is not None else {},
            allow_nan=False,
            sort_keys=True,
            separators=(",", ":"),
        )
        if not structure_only:
            Draft202012Validator(definition.input_schema).validate(json.loads(input_json))
    except (ValueError, SchemaValidationError):
        raise PlanError("Workflow input does not match its schema") from None
    if len(input_json.encode()) > GRAPH_MAX_INPUT_BYTES:
        raise PlanError("Workflow input exceeds the graph.v1 payload limit")

    graph = _Graph(definition)
    start_id = definition.start_definitions[0].node_id
    if sum(node.kind == "start" for node in definition.nodes) != 1:
        raise PlanError("graph.v1 requires exactly one start node")
    configs: dict[str, object] = {}
    for node in definition.nodes:
        try:
            configs[node.node_id] = parse_node_config(node.kind, node.input_mapping)
        except (ValidationError, KeyError):
            if node.kind == "approval":
                raise PlanError("Invalid human task approval configuration") from None
            raise PlanError("Node configuration is not supported by graph.v1") from None
        if (node.kind == "activity") != (node.activity_ref is not None) or (
            node.activity_ref is not None and node.activity_ref != HTTP_JSON_ACTIVITY_REF
        ):
            raise PlanError("Only the built-in HTTP JSON activity is supported")

    branch_of, fork_of_join = _structure(graph, configs)
    guaranteed = _guaranteed_nodes(graph)
    for node in definition.nodes:
        config = configs[node.node_id]
        if isinstance(config, DecisionConfig):
            _check_decision(graph, node, config, guaranteed, configs)

    steps: list[GraphStep] = []
    for node_id in sorted(graph.nodes):
        node = graph.nodes[node_id]
        config = configs[node_id]
        routes = tuple(
            sorted(
                (
                    GraphRoute(
                        port=port,
                        target_node_id=graph.target(node_id, port).target_node_id,
                        target_port=graph.target(node_id, port).target_port,
                    )
                    for port in node.named_ports.outputs
                ),
                key=lambda route: route.port,
            )
        )
        detail: dict[str, object] = {}
        if node.kind == "activity":
            assert isinstance(config, HttpNodeInput)
            detail = {"activity_ref": HTTP_JSON_ACTIVITY_REF, "http": config}
        elif node.kind == "decision":
            detail = {"decision": config}
        elif node.kind == "parallel":
            ports = sorted(node.named_ports.outputs)
            branches = tuple(
                BranchPlan(
                    branch_id=f"{node_id}.{port}",
                    port=port,
                    entry_node_id=graph.target(node_id, port).target_node_id,
                )
                for port in ports
            )
            detail = {
                "fork": ForkPlan(
                    join_node_id=_join_of_fork(graph, node_id, branch_of), branches=branches
                )
            }
        elif node.kind == "join":
            fork_id = fork_of_join[node_id]
            detail = {
                "join": JoinPlan(
                    fork_node_id=fork_id,
                    policy="all",
                    branch_ids=tuple(
                        f"{fork_id}.{port}"
                        for port in sorted(graph.nodes[fork_id].named_ports.outputs)
                    ),
                )
            }
        elif node.kind == "approval":
            detail = {"approval": _approval_plan(node, definition, inputs or {}, structure_only)}
        policy = node.policy if node.kind in _BODY_KINDS else None
        try:
            steps.append(
                GraphStep(
                    node_id=node_id,
                    kind=node.kind,  # type: ignore[arg-type]
                    branch_path=branch_of.get(node_id, ()),
                    routes=routes,
                    timeout_seconds=policy.timeout_seconds if policy else 30,
                    maximum_attempts=policy.maximum_attempts if policy else 1,
                    **detail,  # type: ignore[arg-type]
                )
            )
        except ValidationError:
            raise PlanError("Workflow cannot be represented as a graph.v1 plan") from None

    gated = {step.node_id for step in steps if step.kind in GRAPH_GATED_KINDS}
    if any(node_id not in gated for node_id in breakpoints):
        raise PlanError("Breakpoint must reference a gated step")
    canonical = json.dumps(
        definition.model_dump(mode="json"), sort_keys=True, separators=(",", ":"), allow_nan=False
    )
    if len(canonical.encode()) > MAX_DEFINITION_BYTES:
        raise PlanError("Definition exceeds the graph.v1 payload limit")
    try:
        plan = GraphPlan(
            runtime_version="graph.v1",
            binding=plan_binding,
            workflow_id=definition.workflow_id,
            definition_digest=workflow_definition_digest(definition),
            start_node_id=start_id,
            steps=tuple(steps),
            input_json=input_json,
            debug=debug,
            breakpoints=breakpoints,
        )
        canonical_graph_plan_json(plan)
    except (ValidationError, ValueError):
        raise PlanError("Workflow cannot be represented as a graph.v1 plan") from None
    return plan


def _join_of_fork(graph: _Graph, fork_id: str, branch_of: dict[str, tuple[str, ...]]) -> str:
    fork = graph.nodes[fork_id]
    joins = set()
    for port in fork.named_ports.outputs:
        current = graph.target(fork_id, port).target_node_id
        while graph.nodes[current].kind in _BODY_KINDS:
            current = graph.target(current, "out").target_node_id
        joins.add(current)
    (join_id,) = joins
    return join_id


def _structure(
    graph: _Graph, configs: dict[str, object]
) -> tuple[dict[str, tuple[str, ...]], dict[str, str]]:
    """Check ports and the fork/join discipline; return branch membership and join pairing."""
    branch_of: dict[str, tuple[str, ...]] = {}
    fork_of_join: dict[str, str] = {}
    for node_id, node in graph.nodes.items():
        inputs, outputs = node.named_ports.inputs, node.named_ports.outputs
        kind = node.kind
        if kind == "start":
            expected = inputs == () and outputs == ("out",)
        elif kind == "end":
            expected = inputs == ("in",) and outputs == ()
        elif kind in _BODY_KINDS:
            expected = inputs == ("in",) and outputs == ("out",)
        elif kind == "decision":
            config = configs[node_id]
            assert isinstance(config, DecisionConfig)
            ports = {rule.port for rule in config.rules} | {config.default_port}
            expected = inputs == ("in",) and set(outputs) == ports and len(outputs) == len(ports)
        elif kind == "parallel":
            expected = (
                inputs == ("in",)
                and GRAPH_MIN_BRANCHES <= len(outputs) <= GRAPH_MAX_BRANCHES
                and all(_BRANCH_PORT.fullmatch(port) for port in outputs)
            )
        else:
            expected = (
                outputs == ("out",) and GRAPH_MIN_BRANCHES <= len(inputs) <= GRAPH_MAX_BRANCHES
            )
        if not expected:
            raise PlanError("Node ports do not match the graph.v1 node contract")
        for port in outputs:
            graph.target(node_id, port)
        for port in inputs:
            incoming = [edge for edge in graph.incoming[node_id] if edge.target_port == port]
            if not incoming or (len(incoming) > 1 and (kind == "join" or kind in _BODY_KINDS)):
                raise PlanError("Input ports require a valid number of connections")

    for fork_id, fork in graph.nodes.items():
        if fork.kind != "parallel":
            continue
        joins: set[str] = set()
        for port in fork.named_ports.outputs:
            current = graph.target(fork_id, port).target_node_id
            members: list[str] = []
            while graph.nodes[current].kind in _BODY_KINDS:
                if current in branch_of or len(graph.incoming[current]) != 1:
                    raise PlanError("Parallel branches must be separate linear chains")
                members.append(current)
                branch_of[current] = (f"{fork_id}.{port}",)
                current = graph.target(current, "out").target_node_id
            if not members or graph.nodes[current].kind != "join":
                raise PlanError("Parallel branches must be activity or approval chains to a join")
            last = graph.target(members[-1], "out")
            if last.target_port != port:
                raise PlanError("Join inputs must bind to their fork branches")
            joins.add(current)
        if len(joins) != 1:
            raise PlanError("A parallel node requires exactly one join")
        (join_id,) = joins
        if join_id in fork_of_join or set(graph.nodes[join_id].named_ports.inputs) != set(
            fork.named_ports.outputs
        ):
            raise PlanError("Join must pair with exactly one fork and its branches")
        fork_of_join[join_id] = fork_id
    if {node_id for node_id, node in graph.nodes.items() if node.kind == "join"} != set(
        fork_of_join
    ):
        raise PlanError("Join requires a matching parallel node")
    return branch_of, fork_of_join


def _guaranteed_nodes(graph: _Graph) -> dict[str, frozenset[str]]:
    """Nodes certain to have completed before each node starts (dominance with join union)."""
    guaranteed: dict[str, frozenset[str]] = {}
    for node_id in graph.topological():
        predecessors = [edge.source_node_id for edge in graph.incoming[node_id]]
        if not predecessors:
            guaranteed[node_id] = frozenset()
            continue
        sets = [guaranteed[p] | {p} for p in predecessors]
        guaranteed[node_id] = (
            frozenset().union(*sets)
            if graph.nodes[node_id].kind == "join"
            else frozenset.intersection(*sets)
        )
    return guaranteed


def _check_decision(
    graph: _Graph,
    node: Node,
    config: DecisionConfig,
    guaranteed: dict[str, frozenset[str]],
    configs: dict[str, object],
) -> None:
    for rule in config.rules:
        left = rule.when.left
        if isinstance(left, StatusCodeOperand | ApprovalOutcomeOperand):
            operand = graph.nodes.get(left.node_id)
            required = "activity" if isinstance(left, StatusCodeOperand) else "approval"
            if operand is None or operand.kind != required:
                raise PlanError("Decision operand must name a matching node")
            if left.node_id not in guaranteed[node.node_id]:
                raise PlanError("Decision operand node must complete before the decision")
            if isinstance(left, ApprovalOutcomeOperand):
                approval = configs[left.node_id]
                assert isinstance(approval, ApprovalNodeInput)
                if approval.on_reject != "continue":
                    raise PlanError("Approval outcome operands require on_reject continue")
