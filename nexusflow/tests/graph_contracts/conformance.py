"""Reference conformance helpers for the frozen `graph.v1` contracts (ADR 0073).

These are test oracles, not the production validator or interpreter. The production graph
compiler lives in `graph_preflight` (RT-T03q) and the authoring validator in the designer
forms module; both must agree with these results on the golden fixtures.
"""

import json
from typing import Any

from pydantic import ValidationError

from nexusflow.contracts.graph import (
    GRAPH_NODE_KINDS,
    HTTP_JSON_ACTIVITY_REF,
    NODE_CONFIG_MODELS,
    parse_node_config,
)


def _clean(location: tuple[int | str, ...]) -> list[int | str]:
    """Drop pydantic's discriminated-union tag that follows a `left` operand."""
    result: list[int | str] = []
    skip = False
    for part in location:
        if skip:
            skip = False
            continue
        result.append(part)
        skip = part == "left"
    return result


def _pointer(parts: list[int | str]) -> str:
    return "".join(f"/{part}" for part in parts)


def node_config_issues(kind: str, mapping: dict[str, Any], base: str) -> list[dict[str, str]]:
    """Located codes for one node's `input_mapping`, relative to `base`."""
    try:
        parse_node_config(kind, mapping)
    except ValidationError as error:
        errors = error.errors(include_input=False, include_context=False, include_url=False)
    else:
        return []
    issues: list[dict[str, str]] = []
    paths = {_pointer(_clean(item["loc"])): item for item in errors}
    if kind == "activity" and "/execution_mode" in paths:
        paths = {"/execution_mode": paths["/execution_mode"]}
    for path in sorted(paths):
        if kind == "activity":
            code = (
                "unsupported_execution_mode" if path == "/execution_mode" else "invalid_http_input"
            )
        elif kind == "approval":
            code = "unmanaged_approval"
        elif path == "/default_port":
            code = "missing_default_branch"
        elif path.endswith(("/pointer", "/node_id", "/left")):
            code = "invalid_decision_operand"
        else:
            code = "invalid_decision_rule"
        issues.append({"path": f"{base}/input_mapping{path}", "code": code})
    return issues


def graph_issues(content: dict[str, Any]) -> list[dict[str, str]]:
    """Per-node graph.v1 rules over project content (join pairing is a separate check)."""
    issues: list[dict[str, str]] = []
    for wi, workflow in enumerate(content["workflows"]):
        prefix = f"/workflows/{wi}"
        if workflow["error_routes"]:
            issues.append({"path": f"{prefix}/error_routes", "code": "unsupported_error_routes"})
        for ni, node in enumerate(workflow["nodes"]):
            base = f"{prefix}/nodes/{ni}"
            kind = node["kind"]
            if kind not in GRAPH_NODE_KINDS:
                issues.append({"path": f"{base}/kind", "code": "unsupported_kind"})
                continue
            if kind == "activity" and node["activity_ref"] != HTTP_JSON_ACTIVITY_REF.model_dump(
                mode="json"
            ):
                issues.append({"path": f"{base}/activity_ref", "code": "unsupported_activity"})
                continue
            if kind in NODE_CONFIG_MODELS:
                issues.extend(node_config_issues(kind, node["input_mapping"], base))
    return issues


def fold_trace(entries: list[dict[str, Any]], node_ids: list[str], branches: dict[str, list[str]]):
    """Independent projection of trace entries to (node states, run state)."""
    states = {
        node_id: {
            "node_id": node_id,
            "state": "pending",
            "branch_path": branches.get(node_id, []),
            "route_port": None,
            "skip_reason": None,
        }
        for node_id in node_ids
    }
    run_state = "running"
    for entry in entries:
        if entry["kind"] == "state":
            node = states[entry["node_id"]]
            node.update(
                state=entry["state"],
                route_port=entry.get("route_port"),
                skip_reason=entry.get("skip_reason"),
            )
        elif entry["kind"] == "run":
            run_state = entry["run_state"]
    live = {node["state"] for node in states.values()} & {"running", "waiting_approval"}
    if run_state == "running" and live == {"waiting_approval"}:
        run_state = "waiting_approval"
    return [states[node_id] for node_id in sorted(states)], run_state


def canonical(value: Any) -> str:
    return json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False)
