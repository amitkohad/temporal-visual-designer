"""Golden `mvp-slice` project bound to real mock fixtures, for composition tests.

The golden JSON pins synthetic fixture digests and routes both HTTP nodes through one
connection. The fixture store keeps one scenario per connection revision, so the composed slice
gives the `audit` node its own connection and takes the real digests from the fixture store.
"""

import copy
import json
from collections.abc import Callable
from typing import Any

from nexusflow.tests.graph_contracts import loader

FIXTURES: dict[str, dict[str, Any]] = {
    "hr-api": {
        "method": "GET",
        "path": "/employees/status",
        "status_code": 200,
        "response_json_body": {"status": "active"},
    },
    "audit-api": {
        "method": "POST",
        "path": "/audits",
        "json_body": {"event": "slice-review"},
        "status_code": 201,
        "response_json_body": {"recorded": True},
    },
}
NODE_CONNECTIONS = {"fetch": "hr-api", "audit": "audit-api"}
PROJECT_ID = "mvp-slice"
WORKFLOW_ID = "mvp-slice"


def slice_project(put_fixture: Callable[[str, dict[str, Any]], str]) -> dict[str, Any]:
    """Install each fixture through `put_fixture(connection_id, body) -> digest`; pin the digests."""
    digests = {name: put_fixture(name, copy.deepcopy(body)) for name, body in FIXTURES.items()}
    project = loader.load("project.json")
    content = project["content"]
    content["connections"].append(
        {**content["connections"][0], "connection_id": "audit-api"},
    )
    (workflow,) = content["workflows"]
    for node in workflow["nodes"]:
        connection = NODE_CONNECTIONS.get(node["node_id"])
        if connection is not None:
            node["input_mapping"]["connection_id"] = connection
            node["input_mapping"]["fixture_digest"] = digests[connection]
    # Round-trip so callers hold plain, strict JSON.
    return json.loads(json.dumps(project))
