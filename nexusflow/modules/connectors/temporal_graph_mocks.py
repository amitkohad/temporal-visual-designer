"""Opt-in mock-only dispatch of the built-in HTTP node for `graph.v1` runs (F08-T05t).

Reuses the proof-path adapter checks, deadline and error mapping unchanged; only the registered
activity type differs. The worker policy binds the call to the `graph.v1` workflow type, the
graph HTTP activity type, the trusted scope, namespace and task queue, so a `graph.v1` call can
never reach live dispatch and a live-mode input is refused before the adapter is entered.
"""

from temporalio import activity

from nexusflow.contracts.graph import GRAPH_HTTP_ACTIVITY_TYPE
from nexusflow.modules.connectors.temporal_mocks import HTTPJSONMockActivities
from nexusflow.modules.durable_runtime.types import ActivityCall


class GraphHTTPJSONMockActivities(HTTPJSONMockActivities):
    @activity.defn(name=GRAPH_HTTP_ACTIVITY_TYPE)
    async def dispatch_graph(self, call: ActivityCall) -> str:
        return await HTTPJSONMockActivities.dispatch(self, call)
