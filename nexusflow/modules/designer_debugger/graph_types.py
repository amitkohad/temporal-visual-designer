"""`graph.v1` debug responses and the optional runtime port that serves them (DB-T02o)."""

from typing import Annotated, Protocol

from pydantic import Field

from nexusflow.contracts.graph import GraphDebugEvent, GraphDebugFrontier
from nexusflow.modules.designer_debugger.event_types import DebugEvents
from nexusflow.modules.designer_debugger.reconnect_types import DebugReconnect
from nexusflow.modules.designer_debugger.types import DebugStatus
from nexusflow.modules.durable_runtime.graph_debug import (
    GraphDebugEventBatch,
    GraphDebugReconnectState,
    GraphDebugStatusState,
    GraphDecisionRoute,
)
from nexusflow.modules.durable_runtime.types import DebugEventQuery
from nexusflow.modules.identity_environments.types import Environment


# Subclasses keep the existing route signatures valid; a host that declares the graph type as
# its response model serializes the extra `graph.v1` fields, and an older host drops them.
class GraphDebugStatus(DebugStatus):
    """`DebugStatus` plus the serialized frontier (ADR 0073 s6)."""

    frontier: GraphDebugFrontier


class GraphDebugReconnect(DebugReconnect):
    """`DebugReconnect` plus the serialized frontier read in the same query."""

    frontier: GraphDebugFrontier


class GraphDebugEventPage(DebugEvents):
    """Wire-identical to the frozen `GraphDebugEvents` contract."""

    events: Annotated[tuple[GraphDebugEvent, ...], Field(max_length=25)]  # type: ignore[assignment]


class GraphDebugRuntime(Protocol):
    """Exact-run reads that only `graph.v1` sessions use; commands share `DebugRuntime`."""

    async def graph_status(
        self, placement: Environment, execution_id: str, run_id: str
    ) -> GraphDebugStatusState: ...
    async def graph_reconnect(
        self, placement: Environment, execution_id: str, run_id: str
    ) -> GraphDebugReconnectState: ...
    async def graph_events(
        self, placement: Environment, execution_id: str, run_id: str, query: DebugEventQuery
    ) -> GraphDebugEventBatch: ...
    async def decision_route(
        self, placement: Environment, execution_id: str, run_id: str, node_id: str
    ) -> GraphDecisionRoute: ...
