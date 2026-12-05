"""Offline `graph.v1` authoring validation for the MVP slice (ADR 0073, F03-T002c).

Pure and input-free: it reads project content only, never a catalog, a connection, Temporal or
the network, and its messages never echo configured values. Issues use the frozen
`GraphIssueCode` vocabulary, plus the foundation codes the ADR reuses (`unreachable_node`,
`no_terminal_path`, `unknown_port`, `invalid_start`, `definition_limit`). Paths are RFC 6901
pointers under the project content.
"""

import json
from collections import deque
from collections.abc import Collection
from dataclasses import dataclass, field
from typing import Any

from pydantic import JsonValue, ValidationError

from nexusflow.contracts.graph import (
    GRAPH_MAX_BRANCHES,
    GRAPH_MAX_EDGES,
    GRAPH_MAX_NODES,
    GRAPH_MIN_BRANCHES,
    GRAPH_NODE_KINDS,
    HTTP_JSON_ACTIVITY_REF,
    ORDERING_OPERATORS,
    ApprovalNodeInput,
    DecisionConfig,
    parse_node_config,
)
from nexusflow.contracts.models import Contract, Edge, Node, WorkflowDefinition
from nexusflow.contracts.validation import ValidationIssue
from nexusflow.modules.project_versioning.types import ProjectContent

# A workflow containing one of these kinds can only run on `graph.v1`; the legacy runtime rejects them.
GRAPH_ONLY_KINDS: frozenset[str] = frozenset({"decision", "parallel", "join"})

_MANAGED_TASK_KEYS = frozenset({"rule", "user_ids", "group_ids", "stages", "form"})
_APPROVAL_OUTCOMES = frozenset({"approved", "rejected"})
_DESCRIPTOR_POLICY = {"timeout_seconds": 30, "maximum_attempts": 1}

_MESSAGES: dict[str, str] = {
    "unsupported_kind": "This node kind is not supported by graph.v1",
    "unsupported_error_routes": "graph.v1 has no error routes; a failing node fails the run",
    "unsupported_activity": "Only the built-in HTTP JSON activity is supported by graph.v1",
    "unsupported_execution_mode": "The built-in HTTP node supports mock mode only",
    "unmanaged_approval": "graph.v1 approvals require a valid managed human task",
    "invalid_http_input": "HTTP node input is invalid or contains unsupported fields",
    "invalid_decision_rule": "Decision rule is invalid",
    "invalid_decision_operand": "Decision operand is invalid or unavailable on every path",
    "missing_default_branch": "A decision requires a default branch",
    "invalid_parallel": "A parallel block needs 2-8 connected branches with supported bodies",
    "nested_parallel": "Parallel blocks cannot be nested",
    "unmatched_parallel": "Every parallel branch must reach the same single join",
    "unstructured_parallel": "Parallel branches must remain separate until their own join",
    "unmatched_join": "A join needs exactly the branches of one parallel block",
    "invalid_split": "A decision needs its rule ports and default port, each connected once",
    "unknown_port": "Node ports do not match its kind",
    "invalid_start": "graph.v1 requires exactly one start node",
    "definition_limit": "Workflow exceeds the graph.v1 size limits",
    "unreachable_node": "Node is unreachable from the start",
    "no_terminal_path": "Node cannot reach an end",
}


def graph_v1_workflows(content: ProjectContent) -> frozenset[str]:
    """Workflows that can only be `graph.v1` (they contain a decision, parallel or join)."""
    return frozenset(
        workflow.workflow_id
        for workflow in content.workflows
        if any(node.kind in GRAPH_ONLY_KINDS for node in workflow.nodes)
    )


def validate_graph_v1(
    content: ProjectContent, workflows: Collection[str] | None = None
) -> tuple[ValidationIssue, ...]:
    """Located `graph.v1` errors for the selected workflows (all when `workflows` is None)."""
    issues: list[ValidationIssue] = []
    seen: set[tuple[str, str]] = set()
    for index, workflow in enumerate(content.workflows):
        if workflows is not None and workflow.workflow_id not in workflows:
            continue
        for issue in _Workflow(workflow, f"/workflows/{index}").run():
            if (issue.path, issue.code) not in seen:
                seen.add((issue.path, issue.code))
                issues.append(issue)
    return tuple(issues)


def _clean(location: tuple[int | str, ...]) -> list[int | str]:
    """Drop the discriminated-union tag after `left` and the union arms after `right`."""
    result: list[int | str] = []
    skip = False
    for part in location:
        if skip:
            skip = False
            continue
        result.append(part)
        if part == "right":
            break
        skip = part == "left"
    return result


def _pointer(parts: list[int | str]) -> str:
    return "".join("/" + str(part).replace("~", "~0").replace("/", "~1") for part in parts)


def _literal_kind(value: object) -> str:
    if isinstance(value, bool):
        return "boolean"
    if isinstance(value, int | float):
        return "number"
    return "string" if isinstance(value, str) else "other"


def _type_names(schema: object) -> set[str] | None:
    if not isinstance(schema, dict) or any(
        key in schema for key in ("$ref", "$dynamicRef", "anyOf", "oneOf", "allOf", "not")
    ):
        return None
    declared = schema.get("type")
    names = {declared} if isinstance(declared, str) else set(declared or ())
    names = {"number" if name == "integer" else name for name in names}
    return names if names and names <= {"string", "number", "boolean"} else None


def _input_types(schema: dict[str, JsonValue], pointer: str) -> set[str] | None:
    """Type of an object-path input field when the schema states it unambiguously."""
    current: object = schema
    for raw in pointer.split("/")[1:]:
        if "~" in raw.replace("~0", "").replace("~1", ""):
            return None
        key = raw.replace("~1", "/").replace("~0", "~")
        if not isinstance(current, dict) or current.get("type") != "object":
            return None
        properties = current.get("properties")
        if not isinstance(properties, dict) or key not in properties:
            return None
        current = properties[key]
    return _type_names(current)


@dataclass
class _Workflow:
    workflow: WorkflowDefinition
    prefix: str
    issues: list[ValidationIssue] = field(default_factory=list)

    def __post_init__(self) -> None:
        self.nodes: dict[str, Node] = {}
        self.index: dict[str, int] = {}
        for position, node in enumerate(self.workflow.nodes):
            self.nodes.setdefault(node.node_id, node)
            self.index.setdefault(node.node_id, position)
        self.outgoing: dict[str, list[Edge]] = {key: [] for key in self.nodes}
        self.incoming: dict[str, list[Edge]] = {key: [] for key in self.nodes}
        for edge in self.workflow.edges:
            if edge.source_node_id in self.nodes and edge.target_node_id in self.nodes:
                self.outgoing[edge.source_node_id].append(edge)
                self.incoming[edge.target_node_id].append(edge)
        self.configs: dict[str, Contract] = {}
        self.flagged: set[str] = set()

    def add(self, path: str, code: str) -> None:
        self.issues.append(ValidationIssue(path, code, _MESSAGES[code]))

    def at(self, node_id: str, suffix: str = "") -> str:
        return f"{self.prefix}/nodes/{self.index[node_id]}{suffix}"

    def flag(self, node_id: str, suffix: str, code: str) -> None:
        self.flagged.add(node_id)
        self.add(self.at(node_id, suffix), code)

    def run(self) -> list[ValidationIssue]:
        workflow = self.workflow
        if len(workflow.nodes) > GRAPH_MAX_NODES or len(workflow.edges) > GRAPH_MAX_EDGES:
            self.add(self.prefix, "definition_limit")
        if workflow.error_routes:
            self.add(f"{self.prefix}/error_routes", "unsupported_error_routes")
        starts = [node for node in workflow.nodes if node.kind == "start"]
        for node in starts[1:]:
            self.add(self.at(node.node_id), "invalid_start")
        for node in workflow.nodes:
            self.node_configuration(node)
        for node in workflow.nodes:
            if node.node_id in self.nodes and node.kind in GRAPH_NODE_KINDS:
                self.ports(node)
        self.reachability(starts[0].node_id if starts else None)
        self.fork_join()
        dominators = self.dominators(starts[0].node_id if starts else None)
        for node in workflow.nodes:
            if node.kind == "decision" and node.node_id in self.configs:
                self.decision(node, dominators)
        return self.issues

    def node_configuration(self, node: Node) -> None:
        kind = node.kind
        if kind not in GRAPH_NODE_KINDS:
            self.flag(node.node_id, "/kind", "unsupported_kind")
            return
        if kind == "activity" and (
            node.activity_ref is None
            or node.activity_ref.model_dump(mode="json")
            != HTTP_JSON_ACTIVITY_REF.model_dump(mode="json")
        ):
            self.flag(node.node_id, "/activity_ref", "unsupported_activity")
            return
        mapping = node.input_mapping
        try:
            config = parse_node_config(kind, mapping)
        except ValidationError as error:
            self.configuration_errors(node, error)
            return
        self.configs[node.node_id] = config
        if kind == "activity":
            self.http_extras(node, mapping)
        elif kind == "approval" and isinstance(config, ApprovalNodeInput):
            self.managed_task(node, config)

    def configuration_errors(self, node: Node, error: ValidationError) -> None:
        kind = node.kind
        base = "/input_mapping"
        details = error.errors(include_input=False, include_context=False, include_url=False)
        paths: dict[str, str] = {}
        for item in details:
            path = _pointer(_clean(item["loc"]))
            paths.setdefault(path, item["type"])
        if kind == "activity":
            mode = node.input_mapping.get("execution_mode")
            if isinstance(mode, str) and mode != "mock":
                self.flag(node.node_id, f"{base}/execution_mode", "unsupported_execution_mode")
                return
            for path in sorted(paths):
                self.flag(node.node_id, base + path, "invalid_http_input")
            return
        for path in sorted(paths):
            if kind == "approval":
                code = "unmanaged_approval"
            elif kind == "decision":
                if path == "/default_port" and paths[path] == "missing":
                    code = "missing_default_branch"
                elif path.endswith(("/pointer", "/node_id", "/left")):
                    code = "invalid_decision_operand"
                else:
                    code = "invalid_decision_rule"
            elif kind in ("parallel", "join"):
                code = "invalid_parallel"
            else:
                code = "unsupported_kind"
            self.flag(node.node_id, base + path, code)

    def http_extras(self, node: Node, mapping: dict[str, JsonValue]) -> None:
        # The connector's own model adds the exact path and JSON structural/byte limits.
        from nexusflow.modules.connectors.activity_types import HTTPJSONActivityInput

        try:
            HTTPJSONActivityInput.model_validate_json(json.dumps(mapping, allow_nan=False))
        except ValidationError as error:
            for item in error.errors(include_input=False, include_context=False, include_url=False):
                path = _pointer(list(item["loc"][:1]))
                self.flag(node.node_id, "/input_mapping" + path, "invalid_http_input")
        # exclude_defaults keeps additive RetryPolicy fields (backoff / non-retryable)
        # from failing the ADR 0073 pinned HTTP descriptor policy check.
        if (
            node.policy is not None
            and node.policy.model_dump(mode="json", exclude_defaults=True) != _DESCRIPTOR_POLICY
        ):
            self.flag(node.node_id, "/policy", "invalid_http_input")

    def managed_task(self, node: Node, config: ApprovalNodeInput) -> None:
        task = config.human_task
        if not task or set(task) - _MANAGED_TASK_KEYS:
            self.flag(node.node_id, "/input_mapping/human_task", "unmanaged_approval")
            return
        try:
            self.validate_task(task)
        except Exception:
            self.flag(node.node_id, "/input_mapping/human_task", "unmanaged_approval")

    def validate_task(self, task: dict[str, JsonValue]) -> None:
        # Imported on use: the runtime package already depends on this one.
        from nexusflow.modules.durable_runtime.form_inputs import validate_form_input_bindings
        from nexusflow.modules.durable_runtime.task_approval import parse_task_approval

        bound = validate_form_input_bindings(task, self.workflow.input_schema)
        if bound == task:
            parse_task_approval(json.dumps(task, allow_nan=False))

    def ports(self, node: Node) -> None:
        kind, ports = node.kind, node.named_ports
        inputs, outputs = ports.inputs, ports.outputs
        config = self.configs.get(node.node_id)
        if kind == "decision":
            if isinstance(config, DecisionConfig):
                expected = {rule.port for rule in config.rules} | {config.default_port}
                if inputs != ("in",) or set(outputs) != expected or len(outputs) != len(expected):
                    self.add(self.at(node.node_id), "invalid_split")
                    return
                if any(len(self.port_edges(node.node_id, port)) != 1 for port in outputs):
                    self.add(self.at(node.node_id), "invalid_split")
        elif kind == "parallel":
            branches = [f"branch_{n}" for n in range(1, len(outputs) + 1)]
            if (
                inputs != ("in",)
                or not GRAPH_MIN_BRANCHES <= len(outputs) <= GRAPH_MAX_BRANCHES
                or list(outputs) != branches
                or any(len(self.port_edges(node.node_id, port)) != 1 for port in outputs)
            ):
                self.add(self.at(node.node_id), "invalid_parallel")
        elif kind == "join":
            branches = [f"branch_{n}" for n in range(1, len(inputs) + 1)]
            if (
                outputs != ("out",)
                or not GRAPH_MIN_BRANCHES <= len(inputs) <= GRAPH_MAX_BRANCHES
                or list(inputs) != branches
            ):
                self.add(self.at(node.node_id), "unmatched_join")
        else:
            shapes = {
                "start": ((), ("out",)),
                "activity": (("in",), ("out",)),
                "approval": (("in",), ("out",)),
                "end": (("in",), ()),
            }
            if (inputs, outputs) != shapes[kind]:
                self.add(self.at(node.node_id, "/named_ports"), "unknown_port")

    def port_edges(self, node_id: str, port: str) -> list[Edge]:
        return [edge for edge in self.outgoing[node_id] if edge.source_port == port]

    def reachability(self, start: str | None) -> None:
        reached = {start} if start else set()
        pending = list(reached)
        while pending:
            for edge in self.outgoing[pending.pop()]:
                if edge.target_node_id not in reached:
                    reached.add(edge.target_node_id)
                    pending.append(edge.target_node_id)
        finish = {key for key, node in self.nodes.items() if node.kind == "end"}
        pending = list(finish)
        while pending:
            for edge in self.incoming[pending.pop()]:
                if edge.source_node_id not in finish:
                    finish.add(edge.source_node_id)
                    pending.append(edge.source_node_id)
        for node in self.workflow.nodes:
            if node.node_id not in reached:
                self.add(self.at(node.node_id), "unreachable_node")
            if node.node_id not in finish:
                self.add(self.at(node.node_id), "no_terminal_path")

    def fork_join(self) -> None:
        claimed: set[str] = set()
        for node in self.workflow.nodes:
            if node.kind == "parallel" and node.node_id in self.nodes:
                self.fork(node, claimed)
        for node in self.workflow.nodes:
            if node.kind == "join" and node.node_id not in claimed:
                self.add(self.at(node.node_id), "unmatched_join")

    def fork(self, fork: Node, claimed: set[str]) -> None:
        ports = list(fork.named_ports.outputs)
        if not GRAPH_MIN_BRANCHES <= len(ports) <= GRAPH_MAX_BRANCHES or any(
            len(self.port_edges(fork.node_id, port)) != 1 for port in ports
        ):
            return
        reported = len(self.issues)
        ends: list[tuple[str, str] | None] = []
        isolated = True
        blocked = False
        for port in ports:
            edge = self.port_edges(fork.node_id, port)[0]
            chain: list[str] = []
            end: tuple[str, str] | None = None
            current, target_port = edge.target_node_id, edge.target_port
            for _ in range(len(self.nodes)):
                node = self.nodes[current]
                if node.kind == "join":
                    end = (current, target_port)
                    break
                if node.kind in ("activity", "approval"):
                    chain.append(current)
                    isolated = isolated and len(self.incoming[current]) == 1
                    following = self.outgoing[current]
                    if len(following) != 1:
                        self.add(self.at(fork.node_id), "invalid_parallel")
                        break
                    current, target_port = following[0].target_node_id, following[0].target_port
                elif node.kind == "parallel":
                    self.add(self.at(current), "nested_parallel")
                    break
                elif node.kind == "decision":
                    self.add(self.at(current), "invalid_parallel")
                    break
                elif node.kind == "end":
                    self.add(self.at(fork.node_id), "invalid_parallel")
                    break
                else:
                    blocked = True
                    break
            if end is not None and not chain:
                self.add(self.at(fork.node_id), "invalid_parallel")
            ends.append(end)
        joins = {end[0] for end in ends if end is not None}
        failed = len(self.issues) != reported
        if failed or blocked:
            claimed.update(joins)
            return
        if len(joins) != 1 or None in ends:
            claimed.update(joins)
            self.add(self.at(fork.node_id), "unmatched_parallel")
            return
        join_id = next(iter(joins))
        bound = all(
            end is not None and end[1] == port for end, port in zip(ends, ports, strict=True)
        )
        if (
            join_id in claimed
            or not bound
            or list(self.nodes[join_id].named_ports.inputs) != ports
            or len(self.incoming[join_id]) != len(ports)
        ):
            claimed.add(join_id)
            self.add(self.at(join_id), "unmatched_join")
            return
        claimed.add(join_id)
        if not isolated:
            self.add(self.at(fork.node_id), "unstructured_parallel")

    def dominators(self, start: str | None) -> dict[str, set[str]]:
        if start is None:
            return {}
        degree = {key: len(self.incoming[key]) for key in self.nodes}
        pending = deque(sorted(key for key in self.nodes if key == start or not degree[key]))
        result: dict[str, set[str]] = {}
        while pending:
            key = pending.popleft()
            parents = [edge.source_node_id for edge in self.incoming[key]]
            known = [result[parent] for parent in parents if parent in result]
            if key == start or not known:
                result[key] = {key}
            elif self.nodes[key].kind == "join":
                result[key] = set.union(*known) | {key}
            else:
                result[key] = set.intersection(*known) | {key}
            for edge in self.outgoing[key]:
                degree[edge.target_node_id] -= 1
                if degree[edge.target_node_id] == 0:
                    pending.append(edge.target_node_id)
        return result if len(result) == len(self.nodes) else {}

    def decision(self, node: Node, dominators: dict[str, set[str]]) -> None:
        config = self.configs[node.node_id]
        if not isinstance(config, DecisionConfig):
            return
        above = dominators.get(node.node_id, set()) - {node.node_id}
        for position, rule in enumerate(config.rules):
            when = rule.when
            left = when.left
            rule_path = f"/input_mapping/rules/{position}/when"
            values = list(when.right) if isinstance(when.right, tuple) else [when.right]
            if left.kind == "input":
                types = _input_types(self.workflow.input_schema, left.pointer)
                if types is not None:
                    self.literal_types(node, rule_path, when.op, values, types)
            elif left.kind == "status_code":
                target = self.nodes.get(left.node_id)
                if (
                    target is None
                    or target.kind != "activity"
                    or target.activity_ref is None
                    or target.activity_ref.model_dump(mode="json")
                    != HTTP_JSON_ACTIVITY_REF.model_dump(mode="json")
                    or left.node_id not in above
                ):
                    self.flag(node.node_id, f"{rule_path}/left/node_id", "invalid_decision_operand")
                self.literal_types(node, rule_path, when.op, values, {"number"})
            else:
                target = self.nodes.get(left.node_id)
                continued = (
                    target is not None
                    and target.kind == "approval"
                    and target.input_mapping.get("on_reject") == "continue"
                )
                if not continued or left.node_id not in above:
                    self.flag(node.node_id, f"{rule_path}/left/node_id", "invalid_decision_operand")
                if when.op in ORDERING_OPERATORS or not all(
                    isinstance(value, str) and value in _APPROVAL_OUTCOMES for value in values
                ):
                    self.flag(node.node_id, rule_path, "invalid_decision_rule")

    def literal_types(
        self, node: Node, path: str, op: str, values: list[Any], types: set[str]
    ) -> None:
        if op in ORDERING_OPERATORS and "number" not in types:
            self.flag(node.node_id, path, "invalid_decision_rule")
        elif any(_literal_kind(value) not in types for value in values):
            self.flag(node.node_id, f"{path}/right", "invalid_decision_rule")
