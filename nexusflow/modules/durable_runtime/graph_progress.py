"""Payload-free per-node progress state machine for `graph.v1` runs (ADR 0073 s5, RT-T03r).

Pure and safe to import inside Temporal workflows. Reading progress from a run lives in
`graph_progress_reader`.
"""

import json
from dataclasses import dataclass
from typing import Any

from nexusflow.contracts.graph import (
    GRAPH_PROGRESS_QUERY,
    PROGRESS_MAX_BYTES,
    ExecutionProgress,
    GraphPlan,
    NodeProgress,
)

PROGRESS_MEMO_KEY = GRAPH_PROGRESS_QUERY
_LEGAL = {
    "pending": {"running", "skipped"},
    "running": {"completed", "failed", "waiting_approval", "skipped"},
    "waiting_approval": {"completed", "failed", "skipped"},
}


class GraphTopology:
    """Static routing facts derived once from a plan."""

    def __init__(self, plan: GraphPlan) -> None:
        self.plan = plan
        self.steps = {step.node_id: step for step in plan.steps}
        self.targets = {
            step.node_id: {route.port: route.target_node_id for route in step.routes}
            for step in plan.steps
        }
        self._reach: dict[str, frozenset[str]] = {}

    def target(self, node_id: str, port: str) -> str:
        return self.targets[node_id][port]

    def reach(self, node_id: str) -> frozenset[str]:
        """Every node strictly after `node_id` (the plan is acyclic)."""
        known = self._reach.get(node_id)
        if known is None:
            found: set[str] = set()
            for target in self.targets[node_id].values():
                found.add(target)
                found |= self.reach(target)
            known = self._reach[node_id] = frozenset(found)
        return known

    def untaken(self, decision_id: str, taken_port: str) -> tuple[str, ...]:
        """Nodes only reachable through ports a decision did not take, in node-id order."""
        taken = self.target(decision_id, taken_port)
        keep = {taken} | self.reach(taken)
        dropped: set[str] = set()
        for port, target in self.targets[decision_id].items():
            if port != taken_port:
                dropped |= {target} | self.reach(target)
        return tuple(sorted(dropped - keep))


@dataclass
class _Node:
    state: str = "pending"
    route_port: str | None = None
    skip_reason: str | None = None


class ProgressTracker:
    """Ordered transitions, fixture-shaped trace and the `ExecutionProgress` projection."""

    def __init__(self, plan: GraphPlan, execution_id: str) -> None:
        self.plan = plan
        self.execution_id = execution_id
        self.topology = GraphTopology(plan)
        self.nodes = {step.node_id: _Node() for step in plan.steps}
        self.revision = 0
        self.run_state = "running"
        self.trace: list[dict[str, Any]] = []

    def _entry(self, **entry: Any) -> None:
        self.revision += 1
        self.trace.append({**entry, "seq": self.revision})

    def _move(
        self,
        node_id: str,
        state: str,
        *,
        route_port: str | None = None,
        skip_reason: str | None = None,
    ) -> bool:
        node = self.nodes[node_id]
        if state not in _LEGAL.get(node.state, set()):
            return False
        node.state, node.route_port, node.skip_reason = state, route_port, skip_reason
        entry: dict[str, Any] = {"kind": "state", "node_id": node_id, "state": state}
        if route_port is not None:
            entry["route_port"] = route_port
        if skip_reason is not None:
            entry["skip_reason"] = skip_reason
        self._entry(**entry)
        return True

    def running(self, node_id: str) -> None:
        self._move(node_id, "running")

    def waiting_approval(self, node_id: str) -> None:
        self._move(node_id, "waiting_approval")

    def completed(self, node_id: str, route_port: str | None = None) -> None:
        self._move(node_id, "completed", route_port=route_port)

    def failed(self, node_id: str) -> None:
        self._move(node_id, "failed")

    def skipped(self, node_id: str, reason: str) -> None:
        self._move(node_id, "skipped", skip_reason=reason)

    def external(self, event: str, node_id: str, **detail: str) -> None:
        """Count an externally caused change (approval decided, HTTP failed) as a revision."""
        self._entry(kind="external", event=event, node_id=node_id, **detail)

    def skip_untaken(self, decision_id: str, taken_port: str) -> None:
        for node_id in self.topology.untaken(decision_id, taken_port):
            if self.nodes[node_id].state == "pending":
                self.skipped(node_id, "route_not_taken")

    def finish(self, run_state: str) -> None:
        """Close the run: unfinished live nodes were cancelled, untouched ones never ran."""
        if self.run_state != "running":
            return
        if run_state != "completed":
            for node_id in sorted(self.nodes):
                if self.nodes[node_id].state in {"running", "waiting_approval"}:
                    self.skipped(node_id, "branch_cancelled")
        for node_id in sorted(self.nodes):
            if self.nodes[node_id].state == "pending":
                self.skipped(
                    node_id, "route_not_taken" if run_state == "completed" else "run_failed"
                )
        self.run_state = run_state
        self._entry(kind="run", run_state=run_state)

    @property
    def effective_run_state(self) -> str:
        if self.run_state != "running":
            return self.run_state
        live = {node.state for node in self.nodes.values()} & {"running", "waiting_approval"}
        return "waiting_approval" if live == {"waiting_approval"} else "running"

    def progress(self) -> ExecutionProgress:
        return ExecutionProgress(
            execution_id=self.execution_id,
            release_id=self.plan.binding.release_id,
            definition_digest=self.plan.definition_digest,
            runtime_version="graph.v1",
            run_state=self.effective_run_state,  # type: ignore[arg-type]
            revision=self.revision,
            nodes=tuple(
                NodeProgress(
                    node_id=step.node_id,
                    state=self.nodes[step.node_id].state,  # type: ignore[arg-type]
                    branch_path=step.branch_path,
                    route_port=self.nodes[step.node_id].route_port,
                    skip_reason=self.nodes[step.node_id].skip_reason,  # type: ignore[arg-type]
                )
                for step in self.plan.steps
            ),
        )

    def progress_json(self) -> str:
        return encode_progress(self.progress())


def encode_progress(progress: ExecutionProgress) -> str:
    encoded = json.dumps(
        progress.model_dump(mode="json"), sort_keys=True, separators=(",", ":"), allow_nan=False
    )
    if len(encoded.encode()) > PROGRESS_MAX_BYTES:
        raise ValueError("Progress exceeds the graph.v1 response limit")
    return encoded


def pending_progress(plan: GraphPlan, execution_id: str) -> ExecutionProgress:
    """Progress of a recorded start whose Temporal dispatch has not been acknowledged."""
    base = ProgressTracker(plan, execution_id).progress()
    return base.model_copy(update={"run_state": "dispatch_pending"})


def unreadable_progress(plan: GraphPlan, execution_id: str, run_state: str) -> ExecutionProgress:
    """Closed run that never recorded a terminal projection (terminated, timed out)."""
    tracker = ProgressTracker(plan, execution_id)
    tracker.finish(run_state)
    return tracker.progress()
