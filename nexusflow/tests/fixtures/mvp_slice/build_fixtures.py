"""Deterministic generator for the golden `mvp-slice` fixtures (ADR 0073).

Run `uv run python nexusflow/tests/fixtures/mvp_slice/build_fixtures.py` to rewrite the JSON
files; `test_fixture_freshness` fails when a committed file differs from this generator. The
plan, trace and event streams below are authored literals, not output of any compiler or
interpreter. Only canonical digests and the managed-task string reuse existing proof.v1 code.
"""

import copy
import hashlib
import json
from pathlib import Path
from typing import Any

from nexusflow.contracts.graph import HTTP_JSON_ACTIVITY_REF, workflow_definition_digest
from nexusflow.contracts.models import WorkflowDefinition
from nexusflow.modules.durable_runtime.task_approval import parse_task_approval

ROOT = Path(__file__).parent
WORKFLOW_ID = "mvp-slice"
EXECUTION_ID = "nf-" + "1" * 32
SESSION_ID = "debug-mvp-1"
RELEASE_ID = "rel-mvp-1"
CONFIGURATION_REVISION = "local-v1"
APPROVER = "22222222-2222-4222-8222-222222222222"
HTTP_REF = HTTP_JSON_ACTIVITY_REF.model_dump(mode="json")


def sha(label: str) -> str:
    return "sha256:" + hashlib.sha256(label.encode()).hexdigest()


def port_node(node_id: str, kind: str, inputs: list[str], outputs: list[str], **extra: Any) -> dict:
    return {
        "node_id": node_id,
        "kind": kind,
        "named_ports": {"inputs": inputs, "outputs": outputs},
        "input_mapping": extra.pop("input_mapping", {}),
        **extra,
    }


def edge(source: str, source_port: str, target: str, target_port: str) -> dict:
    return {
        "source_node_id": source,
        "source_port": source_port,
        "target_node_id": target,
        "target_port": target_port,
    }


def http_node(node_id: str, mapping: dict) -> dict:
    return port_node(
        node_id,
        "activity",
        ["in"],
        ["out"],
        input_mapping=mapping,
        activity_ref=HTTP_REF,
        policy={"timeout_seconds": 30, "maximum_attempts": 1},
    )


def workflow() -> dict:
    return {
        "schema_version": "0.1",
        "workflow_id": WORKFLOW_ID,
        "input_schema": {
            "type": "object",
            "properties": {"amount": {"type": "number"}},
            "required": ["amount"],
            "additionalProperties": False,
        },
        "output_schema": {"type": "object"},
        "start_definitions": [{"start_id": "manual", "node_id": "start", "kind": "manual"}],
        "nodes": [
            port_node("start", "start", [], ["out"]),
            http_node(
                "fetch",
                {
                    "connection_id": "hr-api",
                    "connection_revision": "v1",
                    "execution_mode": "mock",
                    "fixture_digest": sha("mvp-slice/fixture/fetch"),
                    "method": "GET",
                    "path": "/employees/status",
                    "json_body": None,
                },
            ),
            port_node(
                "route",
                "decision",
                ["in"],
                ["hold", "review", "auto"],
                input_mapping={
                    "rules": [
                        {
                            "port": "hold",
                            "when": {
                                "left": {"kind": "status_code", "node_id": "fetch"},
                                "op": "ne",
                                "right": 200,
                            },
                        },
                        {
                            "port": "review",
                            "when": {
                                "left": {"kind": "input", "pointer": "/amount"},
                                "op": "gte",
                                "right": 1000,
                            },
                        },
                    ],
                    "default_port": "auto",
                },
            ),
            port_node("fork", "parallel", ["in"], ["branch_1", "branch_2"]),
            port_node(
                "approve",
                "approval",
                ["in"],
                ["out"],
                input_mapping={
                    "human_task": {"rule": "any_one", "user_ids": [APPROVER]},
                    "on_reject": "fail",
                },
            ),
            http_node(
                "audit",
                {
                    "connection_id": "audit-api",
                    "connection_revision": "v1",
                    "execution_mode": "mock",
                    "fixture_digest": sha("mvp-slice/fixture/audit"),
                    "method": "POST",
                    "path": "/audits",
                    "json_body": {"event": "slice-review"},
                },
            ),
            port_node("join", "join", ["branch_1", "branch_2"], ["out"]),
            port_node("done", "end", ["in"], []),
            port_node("stopped", "end", ["in"], []),
        ],
        "edges": [
            edge("start", "out", "fetch", "in"),
            edge("fetch", "out", "route", "in"),
            edge("route", "hold", "stopped", "in"),
            edge("route", "review", "fork", "in"),
            edge("route", "auto", "stopped", "in"),
            edge("fork", "branch_1", "approve", "in"),
            edge("fork", "branch_2", "audit", "in"),
            edge("approve", "out", "join", "branch_1"),
            edge("audit", "out", "join", "branch_2"),
            edge("join", "out", "done", "in"),
        ],
        "error_routes": [],
    }


def layout() -> dict:
    positions = {
        "start": (160, 120),
        "fetch": (160, 240),
        "route": (160, 360),
        "fork": (160, 480),
        "approve": (80, 600),
        "audit": (300, 600),
        "join": (160, 720),
        "done": (360, 720),
        "stopped": (560, 360),
    }
    return {
        "nexus_flow_designer": {
            "schema_version": "0.1",
            "workflows": {
                WORKFLOW_ID: {
                    "nodes": {
                        node_id: {"label": node_id, "description": "", "x": x, "y": y}
                        for node_id, (x, y) in positions.items()
                    }
                }
            },
        }
    }


def project(wf: dict, *, extra_refs: list[dict] | None = None) -> dict:
    return {
        "project_id": "mvp-slice",
        "name": "MVP slice",
        "content": {
            "schema_version": "0.1",
            "workflows": [wf],
            "activity_refs": [HTTP_REF, *(extra_refs or [])],
            "connections": [
                {
                    "connection_id": "hr-api",
                    "connector_type": "http",
                    "configuration_schema": {"type": "object"},
                },
                {
                    "connection_id": "audit-api",
                    "connector_type": "http",
                    "configuration_schema": {"type": "object"},
                },
            ],
            "layout": layout(),
        },
    }


def node(wf: dict, node_id: str) -> dict:
    return next(item for item in wf["nodes"] if item["node_id"] == node_id)


def index(wf: dict, node_id: str) -> int:
    return [item["node_id"] for item in wf["nodes"]].index(node_id)


def path(wf: dict, node_id: str, suffix: str = "") -> str:
    return f"/workflows/0/nodes/{index(wf, node_id)}{suffix}"


def variants() -> dict[str, tuple[dict, list[dict], str]]:
    """Return {name: (project, expected issues, description)}; paths are content-relative."""
    result: dict[str, tuple[dict, list[dict], str]] = {}

    wf = workflow()
    wf["nodes"] = [n for n in wf["nodes"] if n["node_id"] not in {"fork", "approve", "audit"}]
    node(wf, "join")["named_ports"]["inputs"] = ["in"]
    wf["edges"] = [
        edge("start", "out", "fetch", "in"),
        edge("fetch", "out", "route", "in"),
        edge("route", "hold", "stopped", "in"),
        edge("route", "review", "join", "in"),
        edge("route", "auto", "stopped", "in"),
        edge("join", "out", "done", "in"),
    ]
    result["unpaired-join"] = (
        project(wf),
        [{"path": path(wf, "join"), "code": "unmatched_join"}],
        "A join reachable without a fork has fewer than two incoming branches.",
    )

    wf = workflow()
    del node(wf, "route")["input_mapping"]["default_port"]
    result["missing-default-branch"] = (
        project(wf),
        [
            {
                "path": path(wf, "route", "/input_mapping/default_port"),
                "code": "missing_default_branch",
            }
        ],
        "A decision must name a default port in addition to its ordered rules.",
    )

    wf = workflow()
    audit = node(wf, "audit")
    audit.update(kind="loop", maximum_iterations=3, input_mapping={})
    del audit["activity_ref"], audit["policy"]
    result["unsupported-kind-loop"] = (
        project(wf),
        [{"path": path(wf, "audit", "/kind"), "code": "unsupported_kind"}],
        "`loop` is accepted by the foundation contract but rejected for graph.v1.",
    )

    wf = workflow()
    audit = node(wf, "audit")
    audit.update(kind="wait", input_mapping={"seconds": 1})
    del audit["activity_ref"], audit["policy"]
    result["unsupported-kind-wait"] = (
        project(wf),
        [{"path": path(wf, "audit", "/kind"), "code": "unsupported_kind"}],
        "`wait` keeps proof.v1 behavior and is rejected for graph.v1.",
    )

    wf = workflow()
    wf["error_routes"] = [edge("fetch", "out", "stopped", "in")]
    result["unsupported-error-routes"] = (
        project(wf),
        [{"path": "/workflows/0/error_routes", "code": "unsupported_error_routes"}],
        "graph.v1 has no error routes; a failing node fails the run.",
    )

    wf = workflow()
    custom = {
        "activity_id": "send-notification",
        "version": "1.0.0",
        "artifact_digest": "sha256:" + "a" * 64,
    }
    node(wf, "audit")["activity_ref"] = custom
    result["custom-activity"] = (
        project(wf, extra_refs=[custom]),
        [{"path": path(wf, "audit", "/activity_ref"), "code": "unsupported_activity"}],
        "Only the built-in HTTP JSON descriptor may be an activity in graph.v1.",
    )

    wf = workflow()
    fetch_input = node(wf, "fetch")["input_mapping"]
    fetch_input["execution_mode"] = "live"
    fetch_input["fixture_digest"] = None
    result["live-http-mode"] = (
        project(wf),
        [
            {
                "path": path(wf, "fetch", "/input_mapping/execution_mode"),
                "code": "unsupported_execution_mode",
            }
        ],
        "The MVP slice HTTP node is mock-only; live mode stays gated.",
    )

    wf = workflow()
    node(wf, "fetch")["input_mapping"]["headers"] = {"x-demo": "1"}
    result["http-extra-field"] = (
        project(wf),
        [{"path": path(wf, "fetch", "/input_mapping/headers"), "code": "invalid_http_input"}],
        "The HTTP node accepts no headers, credentials or other undeclared fields.",
    )

    wf = workflow()
    node(wf, "route")["input_mapping"]["rules"][1]["when"]["left"]["pointer"] = "amount"
    result["bad-input-pointer"] = (
        project(wf),
        [
            {
                "path": path(wf, "route", "/input_mapping/rules/1/when/left/pointer"),
                "code": "invalid_decision_operand",
            }
        ],
        "A workflow-input operand is a JSON Pointer that starts with a slash.",
    )

    wf = workflow()
    node(wf, "route")["input_mapping"]["rules"][1]["when"].update(op="in", right=5)
    result["in-operator-scalar"] = (
        project(wf),
        [
            {
                "path": path(wf, "route", "/input_mapping/rules/1/when"),
                "code": "invalid_decision_rule",
            }
        ],
        "Operator `in` takes a literal list.",
    )

    wf = workflow()
    node(wf, "approve")["input_mapping"] = {}
    result["unmanaged-approval"] = (
        project(wf),
        [{"path": path(wf, "approve", "/input_mapping/human_task"), "code": "unmanaged_approval"}],
        "graph.v1 approvals must be managed tasks (task-ID-bound completion).",
    )
    return result


def outcome_route_workflow() -> dict:
    """Valid second graph: a post-join decision on an approval outcome (on_reject continue)."""
    wf = workflow()
    node(wf, "approve")["input_mapping"]["on_reject"] = "continue"
    wf["nodes"] = [n for n in wf["nodes"] if n["node_id"] != "done"]
    wf["nodes"] += [
        port_node(
            "verdict",
            "decision",
            ["in"],
            ["accepted", "declined"],
            input_mapping={
                "rules": [
                    {
                        "port": "accepted",
                        "when": {
                            "left": {"kind": "approval_outcome", "node_id": "approve"},
                            "op": "eq",
                            "right": "approved",
                        },
                    }
                ],
                "default_port": "declined",
            },
        ),
        port_node("done", "end", ["in"], []),
        port_node("declined", "end", ["in"], []),
    ]
    wf["edges"] = [e for e in wf["edges"] if e["source_node_id"] != "join"] + [
        edge("join", "out", "verdict", "in"),
        edge("verdict", "accepted", "done", "in"),
        edge("verdict", "declined", "declined", "in"),
    ]
    return wf


NODE_IDS = ["approve", "audit", "done", "fetch", "fork", "join", "route", "start", "stopped"]
BINDING = {
    "organization_id": "local-demo",
    "environment_id": "dev",
    "release_id": RELEASE_ID,
    "release_digest": sha("mvp-slice/release"),
    "configuration_revision": CONFIGURATION_REVISION,
    "runtime_version": "graph.v1",
}


def route(port: str, target: str, target_port: str = "in") -> dict:
    return {"port": port, "target_node_id": target, "target_port": target_port}


def step(node_id: str, kind: str, routes: list[dict], **extra: Any) -> dict:
    base: dict[str, Any] = {
        "node_id": node_id,
        "kind": kind,
        "branch_path": [],
        "routes": routes,
        "activity_ref": None,
        "http": None,
        "decision": None,
        "fork": None,
        "join": None,
        "approval": None,
        "timeout_seconds": 30,
        "maximum_attempts": 1,
    }
    base.update(extra)
    return base


def plan(amount: int = 2500) -> dict:
    wf = workflow()
    approval = parse_task_approval(
        json.dumps(node(wf, "approve")["input_mapping"]["human_task"])
    ).model_dump(mode="json", exclude_none=True)
    branch_1, branch_2 = "fork.branch_1", "fork.branch_2"
    steps = [
        step(
            "approve",
            "approval",
            [route("out", "join", "branch_1")],
            branch_path=[branch_1],
            approval={
                "task_approval_json": json.dumps(approval, sort_keys=True, separators=(",", ":")),
                "on_reject": "fail",
            },
        ),
        step(
            "audit",
            "activity",
            [route("out", "join", "branch_2")],
            branch_path=[branch_2],
            activity_ref=HTTP_REF,
            http=node(wf, "audit")["input_mapping"],
        ),
        step("done", "end", []),
        step(
            "fetch",
            "activity",
            [route("out", "route")],
            activity_ref=HTTP_REF,
            http=node(wf, "fetch")["input_mapping"],
        ),
        step(
            "fork",
            "parallel",
            [route("branch_1", "approve"), route("branch_2", "audit")],
            fork={
                "join_node_id": "join",
                "branches": [
                    {"branch_id": branch_1, "port": "branch_1", "entry_node_id": "approve"},
                    {"branch_id": branch_2, "port": "branch_2", "entry_node_id": "audit"},
                ],
            },
        ),
        step(
            "join",
            "join",
            [route("out", "done")],
            join={"fork_node_id": "fork", "policy": "all", "branch_ids": [branch_1, branch_2]},
        ),
        step(
            "route",
            "decision",
            [route("auto", "stopped"), route("hold", "stopped"), route("review", "fork")],
            decision=node(wf, "route")["input_mapping"],
        ),
        step("start", "start", [route("out", "fetch")]),
        step("stopped", "end", []),
    ]
    return {
        "runtime_version": "graph.v1",
        "binding": BINDING,
        "workflow_id": WORKFLOW_ID,
        "definition_digest": workflow_definition_digest(
            WorkflowDefinition.model_validate_json(json.dumps(wf))
        ),
        "start_node_id": "start",
        "steps": steps,
        "input_json": json.dumps({"amount": amount}, sort_keys=True, separators=(",", ":")),
        "debug": False,
        "breakpoints": [],
    }


BRANCH = {"approve": ["fork.branch_1"], "audit": ["fork.branch_2"]}


def state(node_id: str, new_state: str, **extra: Any) -> dict:
    return {"kind": "state", "node_id": node_id, "state": new_state, **extra}


def skipped(nodes: list[str], reason: str) -> list[dict]:
    return [state(n, "skipped", skip_reason=reason) for n in sorted(nodes)]


def run_through(first: str, *rest: str) -> list[dict]:
    return [entry for n in (first, *rest) for entry in (state(n, "running"), state(n, "completed"))]


def scenarios() -> list[dict]:
    head = run_through("start", "fetch")
    review_head = [
        *head,
        state("route", "running"),
        state("route", "completed", route_port="review"),
        *skipped(["stopped"], "route_not_taken"),
        *run_through("fork"),
    ]
    waiting = [state("approve", "running"), state("approve", "waiting_approval")]
    audit_ok = [state("audit", "running"), state("audit", "completed")]
    items = [
        {
            "scenario_id": "review-approved",
            "description": "Review route; approval approved; run completes through the join.",
            "workflow_input": {"amount": 2500},
            "approval_outcome": "approved",
            "mock_overrides": {},
            "entries": [
                *review_head,
                *waiting,
                *audit_ok,
                {
                    "kind": "external",
                    "event": "approval_decided",
                    "node_id": "approve",
                    "outcome": "approved",
                },
                state("approve", "completed"),
                *run_through("join", "done"),
                {"kind": "run", "run_state": "completed"},
            ],
        },
        {
            "scenario_id": "auto-route",
            "description": "Default route; the fork and everything behind it are skipped.",
            "workflow_input": {"amount": 50},
            "approval_outcome": None,
            "mock_overrides": {},
            "entries": [
                *head,
                state("route", "running"),
                state("route", "completed", route_port="auto"),
                *skipped(["approve", "audit", "done", "fork", "join"], "route_not_taken"),
                *run_through("stopped"),
                {"kind": "run", "run_state": "completed"},
            ],
        },
        {
            "scenario_id": "review-rejected",
            "description": "Approval rejected with on_reject fail: the run fails; no compensation.",
            "workflow_input": {"amount": 2500},
            "approval_outcome": "rejected",
            "mock_overrides": {},
            "entries": [
                *review_head,
                *waiting,
                *audit_ok,
                {
                    "kind": "external",
                    "event": "approval_decided",
                    "node_id": "approve",
                    "outcome": "rejected",
                },
                state("approve", "failed"),
                *skipped(["done", "join"], "run_failed"),
                {"kind": "run", "run_state": "failed"},
            ],
        },
        {
            "scenario_id": "audit-fails",
            "description": "First failing branch (audit mock mismatch) cancels the waiting sibling.",
            "workflow_input": {"amount": 2500},
            "approval_outcome": None,
            "mock_overrides": {"audit": "fixture_mismatch"},
            "entries": [
                *review_head,
                *waiting,
                state("audit", "running"),
                {
                    "kind": "external",
                    "event": "http_failed",
                    "node_id": "audit",
                    "code": "fixture_mismatch",
                },
                state("audit", "failed"),
                *skipped(["approve"], "branch_cancelled"),
                *skipped(["done", "join"], "run_failed"),
                {"kind": "run", "run_state": "failed"},
            ],
        },
    ]
    for scenario in items:
        for number, entry in enumerate(scenario["entries"], start=1):
            entry["seq"] = number
    return items


def fold(entries: list[dict], upto: int) -> tuple[list[dict], str]:
    states: dict[str, dict] = {
        n: {
            "node_id": n,
            "state": "pending",
            "branch_path": BRANCH.get(n, []),
            "route_port": None,
            "skip_reason": None,
        }
        for n in NODE_IDS
    }
    run_state = "running"
    for entry in entries[:upto]:
        if entry["kind"] == "state":
            current = states[entry["node_id"]]
            current["state"] = entry["state"]
            current["route_port"] = entry.get("route_port")
            current["skip_reason"] = entry.get("skip_reason")
        elif entry["kind"] == "run":
            run_state = entry["run_state"]
    if run_state == "running":
        live = [
            s["state"] for s in states.values() if s["state"] in {"running", "waiting_approval"}
        ]
        if live and all(value == "waiting_approval" for value in live):
            run_state = "waiting_approval"
    return [states[n] for n in NODE_IDS], run_state


def progress(entries: list[dict], upto: int) -> dict:
    nodes, run_state = fold(entries, upto)
    digest = plan()["definition_digest"]
    return {
        "execution_id": EXECUTION_ID,
        "release_id": RELEASE_ID,
        "definition_digest": digest,
        "runtime_version": "graph.v1",
        "run_state": run_state,
        "revision": upto,
        "nodes": nodes,
    }


def trace() -> dict:
    items = scenarios()
    for scenario in items:
        scenario["final_progress"] = progress(scenario["entries"], len(scenario["entries"]))
    return {
        "workflow_id": WORKFLOW_ID,
        "ordering": "canonical-serialized",
        "ordering_note": (
            "Entries follow the serialized frontier (ready nodes in node-id order). Normal "
            "runs may interleave parallel branches; they must satisfy partial_order and reach "
            "the same final_progress."
        ),
        "partial_order": [
            ["start", "fetch"],
            ["fetch", "route"],
            ["route", "fork"],
            ["route", "stopped"],
            ["fork", "approve"],
            ["fork", "audit"],
            ["approve", "join"],
            ["audit", "join"],
            ["join", "done"],
        ],
        "scenarios": items,
    }


def debug_events() -> dict:
    """Serialized debug stream of `review-approved` with stepping on (31 events)."""
    rows: list[dict] = []
    revision = 0

    def add(kind: str, node_id: str | None, run_state: str, port: str | None = None) -> None:
        rows.append(
            {
                "sequence": len(rows) + 1,
                "kind": kind,
                "node_id": node_id,
                "state": run_state,
                "revision": revision,
                "branch_path": BRANCH.get(node_id or "", []),
                "port": port,
            }
        )

    def started(n: str) -> None:
        add("step_started", n, "running")

    def completed(n: str) -> None:
        add("step_completed", n, "running")

    def gate(n: str) -> None:
        nonlocal revision
        add("paused", n, "paused")
        revision += 1
        add("command_accepted", n, "paused")

    started("start")
    completed("start")
    gate("fetch")
    started("fetch")
    completed("fetch")
    gate("route")
    started("route")
    add("decision_routed", "route", "running", "review")
    completed("route")
    started("fork")
    add("fork_started", "fork", "running")
    completed("fork")
    gate("approve")
    started("approve")
    add("waiting", "approve", "creating_task")
    add("waiting", "approve", "waiting_approval")
    gate("audit")
    started("audit")
    completed("audit")
    revision += 1
    add("command_accepted", "approve", "waiting_approval")
    completed("approve")
    started("join")
    add("join_completed", "join", "running")
    completed("join")
    started("done")
    completed("done")
    add("completed", None, "completed")

    def frontier(next_node: str, queued: list[str], in_flight: list[str]) -> dict:
        return {
            "order": "node_id_ascending",
            "next_node_id": next_node,
            "queued": queued,
            "in_flight": in_flight,
        }

    seq = {(r["kind"], r["node_id"]): r["sequence"] for r in rows if r["kind"] == "paused"}
    return {
        "scenario_id": "review-approved",
        "mode": "step_over at every gate",
        "events": rows,
        "pages": [
            {"after": 0, "limit": 25, "returned": [1, 25], "next_after": 25, "has_more": True},
            {
                "after": 25,
                "limit": 25,
                "returned": [26, len(rows)],
                "next_after": len(rows),
                "has_more": False,
            },
        ],
        "frontier_at_pause": {
            str(seq[("paused", "fetch")]): frontier("fetch", ["fetch"], []),
            str(seq[("paused", "route")]): frontier("route", ["route"], []),
            str(seq[("paused", "approve")]): frontier("approve", ["approve", "audit"], []),
            str(seq[("paused", "audit")]): frontier("audit", ["audit"], ["approve"]),
        },
    }


def api_responses() -> dict:
    trace_data = trace()
    review = trace_data["scenarios"][0]
    events = debug_events()
    expected = {name: issues for name, (_, issues, _) in variants().items()}
    snapshot = {
        "release_id": RELEASE_ID,
        "definition_digest": plan()["definition_digest"],
        "runtime_version": "graph.v1",
        "node_id": "audit",
        "state": "paused",
        "revision": 3,
        "completed_nodes": ["fetch", "fork", "route", "start"],
    }
    first = {k: v for k, v in events.items() if k in {"events"}}["events"]
    return {
        "validation": {
            "valid": [],
            "invalid": {
                name: [{**issue, "message": "Invalid contract field"} for issue in issues]
                for name, issues in expected.items()
            },
        },
        "execution_status": {
            "release_id": RELEASE_ID,
            "definition_digest": plan()["definition_digest"],
            "runtime_version": "graph.v1",
            "node_id": "approve",
            "state": "waiting_approval",
            "revision": 0,
            "completed_nodes": ["audit", "fetch", "fork", "route", "start"],
        },
        "progress": {
            "running": progress(review["entries"], 4),
            "waiting_approval": progress(review["entries"], 13),
            "completed": review["final_progress"],
            "failed": trace_data["scenarios"][3]["final_progress"],
        },
        "debug_status": {
            "session": {
                "session_id": SESSION_ID,
                "project_id": "mvp-slice",
                "source_revision": 1,
                "workflow_id": WORKFLOW_ID,
                "configuration_revision": CONFIGURATION_REVISION,
                "definition_digest": plan()["definition_digest"],
                "actor_id": "local-demo-user",
                "created_at": "2026-12-04T00:00:00Z",
                "execution_id": EXECUTION_ID,
                "temporal_run_id": "run-1",
                "state": "started",
            },
            "snapshot": snapshot,
            "frontier": events["frontier_at_pause"][
                str(
                    next(
                        r["sequence"]
                        for r in events["events"]
                        if r["kind"] == "paused" and r["node_id"] == "audit"
                    )
                )
            ],
        },
        "debug_events_page_1": {
            "session_id": SESSION_ID,
            "events": first[:25],
            "earliest_sequence": 1,
            "latest_sequence": len(first),
            "next_after": 25,
            "has_more": True,
            "gap": False,
        },
        "debug_events_page_2": {
            "session_id": SESSION_ID,
            "events": first[25:],
            "earliest_sequence": 1,
            "latest_sequence": len(first),
            "next_after": len(first),
            "has_more": False,
            "gap": False,
        },
        "step_output_fetch": {
            "session_id": SESSION_ID,
            "workflow_id": WORKFLOW_ID,
            "source_revision": 1,
            "definition_digest": plan()["definition_digest"],
            "node_id": "fetch",
            "activity_ref": HTTP_REF,
            "values": {
                "operation_id": "http-" + sha("mvp-slice/operation/fetch")[7:],
                "status_code": 200,
                "execution_mode": "mock",
            },
            "redacted_paths": [],
            "truncated": False,
        },
        "route_inspection": {
            "session_id": SESSION_ID,
            "node_id": "route",
            "port": "review",
            "rule_index": 1,
        },
    }


def files() -> dict[str, Any]:
    wf = workflow()
    outputs: dict[str, Any] = {
        "project.json": project(wf),
        "workflow.json": wf,
        "inputs.json": {"review": {"amount": 2500}, "auto": {"amount": 50}},
        "binding.json": BINDING,
        "expected_plan.json": plan(),
        "expected_trace.json": trace(),
        "expected_debug_events.json": debug_events(),
        "api_responses.json": api_responses(),
        "valid/approval-outcome-route.json": project(outcome_route_workflow()),
        "invalid/expected.json": {
            name: {"description": desc, "issues": issues}
            for name, (_, issues, desc) in variants().items()
        },
    }
    for name, (body, _, _) in variants().items():
        outputs[f"invalid/{name}.json"] = body
    return outputs


def main() -> None:
    for relative, value in files().items():
        target = ROOT / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(
            json.dumps(copy.deepcopy(value), indent=2, sort_keys=True) + "\n", encoding="utf-8"
        )


if __name__ == "__main__":
    main()
