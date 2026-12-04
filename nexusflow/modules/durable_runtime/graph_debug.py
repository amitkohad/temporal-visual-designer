"""Serialized-frontier debug state for `graph.v1` runs (DB-T02o, ADR 0073 s6).

Pure and safe to import inside Temporal workflows. Ready gated nodes that must pause wait in
one queue ordered by node id; only the queue head is announced as `paused` and only it can be
stepped. A released node keeps the frontier focus until it completes, fails or parks on a
human-task wait, so the next head is announced at a deterministic point of the history.
"""

from dataclasses import dataclass, field

from nexusflow.contracts.graph import (
    GRAPH_DEBUG_FRONTIER_ORDER,
    GRAPH_GATED_KINDS,
    GraphPlan,
    command_node_id,
    serialized_frontier,
)
from nexusflow.modules.durable_runtime.types import (
    DEBUG_EVENT_PAGE_LIMIT,
    DEBUG_EVENT_RETENTION,
    Snapshot,
)

DEBUG_FRONTIER_QUERY = "debug_frontier"
DECISION_ROUTE_QUERY = "decision_route"


@dataclass(frozen=True)
class GraphDebugRuntimeEvent:
    sequence: int
    kind: str
    node_id: str | None
    state: str
    revision: int
    branch_path: tuple[str, ...] = ()
    port: str | None = None


@dataclass(frozen=True)
class GraphDebugEventBatch:
    snapshot: Snapshot
    events: tuple[GraphDebugRuntimeEvent, ...]
    earliest_sequence: int
    latest_sequence: int
    next_after: int
    has_more: bool
    gap: bool


@dataclass(frozen=True)
class GraphFrontierState:
    order: str
    next_node_id: str
    queued: tuple[str, ...]
    in_flight: tuple[str, ...]


@dataclass(frozen=True)
class GraphDebugStatusState:
    snapshot: Snapshot
    frontier: GraphFrontierState


@dataclass(frozen=True)
class GraphDebugReconnectState:
    snapshot: Snapshot
    breakpoints: tuple[str, ...]
    earliest_sequence: int
    latest_sequence: int
    frontier: GraphFrontierState


@dataclass(frozen=True)
class GraphDecisionRoute:
    snapshot: Snapshot
    node_id: str
    port: str
    rule_index: int | None


@dataclass
class GraphDebugState:
    """Mutable gate bookkeeping owned by one workflow instance."""

    plan: GraphPlan
    breakpoints: tuple[str, ...] = ()
    stepping: bool = True
    permit: str = ""
    focus: str = ""
    cancellation_requested: bool = False
    terminal: str = ""
    queue: list[str] = field(default_factory=list)
    announced: set[str] = field(default_factory=set)
    in_flight: dict[str, str] = field(default_factory=dict)
    sequence: int = 0
    log: list[GraphDebugRuntimeEvent] = field(default_factory=list)

    def __post_init__(self) -> None:
        self.breakpoints = tuple(sorted(set(self.plan.breakpoints)))
        self.gated = frozenset(
            step.node_id for step in self.plan.steps if step.kind in GRAPH_GATED_KINDS
        )
        self.branch = {step.node_id: step.branch_path for step in self.plan.steps}

    def must_pause(self, node_id: str) -> bool:
        return node_id in self.gated and (self.stepping or node_id in self.breakpoints)

    def enqueue(self, node_id: str) -> None:
        if node_id not in self.queue:
            self.queue.append(node_id)
            self.queue.sort()

    def released(self, node_id: str) -> bool:
        """A permit for this node, or `continue` mode for a not-yet-announced non-breakpoint."""
        if self.cancellation_requested:
            return False
        if self.permit == node_id:
            return True
        return (
            not self.stepping and node_id not in self.breakpoints and node_id not in self.announced
        )

    def head(self) -> str:
        return self.queue[0] if self.queue else ""

    def paused(self) -> bool:
        """The announced head waits; a granted permit stays paused until the step resumes."""
        head = self.head()
        return bool(head) and not self.focus and head in self.announced

    def frontier(self) -> GraphFrontierState:
        queued = serialized_frontier(self.queue)
        in_flight = serialized_frontier(self.in_flight)
        return GraphFrontierState(
            GRAPH_DEBUG_FRONTIER_ORDER, command_node_id(queued, in_flight), queued, in_flight
        )

    def state(self, started: bool) -> str:
        if self.terminal:
            return self.terminal
        if self.cancellation_requested:
            return "cancelling"
        if not started:
            return "starting"
        if self.paused():
            return "paused"
        live = set(self.in_flight.values())
        for candidate in ("running", "creating_task", "waiting_approval"):
            if candidate in live:
                return candidate
        return "running"

    def record(
        self,
        kind: str,
        node_id: str | None,
        state: str,
        revision: int,
        port: str | None = None,
    ) -> None:
        self.sequence += 1
        self.log.append(
            GraphDebugRuntimeEvent(
                self.sequence,
                kind,
                node_id,
                state,
                revision,
                self.branch.get(node_id, ()) if node_id else (),
                port,
            )
        )
        if len(self.log) > DEBUG_EVENT_RETENTION:
            del self.log[:-DEBUG_EVENT_RETENTION]

    def earliest(self) -> int:
        return self.log[0].sequence if self.log else 0

    def page(self, after: int, limit: int) -> tuple[tuple[GraphDebugRuntimeEvent, ...], bool]:
        """Events after the cursor and whether the retained tail skipped some of them."""
        if (
            type(after) is not int
            or not 0 <= after <= self.sequence
            or type(limit) is not int
            or not 1 <= limit <= DEBUG_EVENT_PAGE_LIMIT
        ):
            raise ValueError("Invalid debug event cursor")
        earliest = self.earliest()
        events = tuple(event for event in self.log if event.sequence > after)[:limit]
        return events, bool(earliest and after < earliest - 1)
