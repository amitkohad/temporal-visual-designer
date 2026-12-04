"""`graph.v1` debug responses and the optional runtime port that serves them (DB-T02o)."""

from typing import Annotated, Protocol

from pydantic import Field

from nexusflow.contracts.graph import GraphDebugFrontier
from nexusflow.contracts.models import Contract, Identifier
from nexusflow.modules.designer_debugger.event_types import Sequence
from nexusflow.modules.designer_debugger.types import DebugSession
from nexusflow.modules.durable_runtime.graph_debug import (
    GraphDebugEventBatch,
    GraphDebugReconnectState,
    GraphDebugStatusState,
    GraphDecisionRoute,
)
from nexusflow.modules.durable_runtime.types import DebugEventQuery, Snapshot
from nexusflow.modules.identity_environments.types import Environment


class GraphDebugStatus(Contract):
    """`DebugStatus` plus the serialized frontier (ADR 0073 s6)."""

    session: DebugSession
    snapshot: Snapshot
    frontier: GraphDebugFrontier


class GraphDebugReconnect(Contract):
    """`DebugReconnect` plus the serialized frontier read in the same query."""

    session_id: Identifier
    snapshot: Snapshot
    breakpoints: Annotated[tuple[Identifier, ...], Field(max_length=100)]
    earliest_sequence: Sequence
    latest_sequence: Sequence
    next_after: Sequence
    frontier: GraphDebugFrontier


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
