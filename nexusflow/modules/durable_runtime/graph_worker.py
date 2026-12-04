"""Worker composition for `graph.v1` (RT-T03q): the interpreter workflow and its activities.

`graph_worker_options` returns the `workflows`/`activities` entries for a Temporal worker so a
host adds `graph.v1` support without changing how the existing runtime is registered. HTTP dispatch is
mock-only and optional; approvals need the trusted task-creation activity.
"""

from typing import Any

from nexusflow.modules.connectors.temporal_graph_mocks import GraphHTTPJSONMockActivities
from nexusflow.modules.durable_runtime.graph_workflow import GraphWorkflow
from nexusflow.modules.durable_runtime.task_creation import TaskCreationActivities


def graph_worker_options(
    *,
    http: GraphHTTPJSONMockActivities | None = None,
    tasks: TaskCreationActivities | None = None,
) -> dict[str, Any]:
    activities: list[Any] = []
    if http is not None:
        activities.append(http.dispatch_graph)
    if tasks is not None:
        activities.append(tasks.create)
    options: dict[str, Any] = {"workflows": [GraphWorkflow]}
    if activities:
        options["activities"] = activities
    return options
