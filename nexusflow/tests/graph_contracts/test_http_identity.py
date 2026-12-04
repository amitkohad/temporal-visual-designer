"""The built-in HTTP node is pinned to the connector descriptor and stays mock-only."""

import json
import re

import pytest
from pydantic import ValidationError

from nexusflow.contracts.graph import (
    HTTP_JSON_ACTIVITY_REF,
    HTTP_JSON_CAPABILITY,
    HTTP_JSON_CONNECTOR_TYPE,
    HttpNodeInput,
    HttpNodeOutput,
    graph_operation_id,
)
from nexusflow.modules.connectors.activity_descriptor import http_json_activity_descriptor
from nexusflow.modules.connectors.activity_types import (
    HTTPJSONActivityInput,
    HTTPJSONActivityOutput,
)

from . import loader


def test_identity_equals_the_registered_descriptor():
    descriptor = http_json_activity_descriptor()
    assert descriptor.activity_ref == HTTP_JSON_ACTIVITY_REF
    assert descriptor.runtime_requirements == (HTTP_JSON_CAPABILITY,)
    assert descriptor.connection_requirements == (HTTP_JSON_CONNECTOR_TYPE,)


def test_node_input_is_the_mock_subset_of_the_activity_input():
    assert set(HttpNodeInput.model_fields) == set(HTTPJSONActivityInput.model_fields)
    assert set(HttpNodeOutput.model_fields) == set(HTTPJSONActivityOutput.model_fields)
    for node_id in ("fetch", "audit"):
        node = next(n for n in loader.load("workflow.json")["nodes"] if n["node_id"] == node_id)
        text = json.dumps(node["input_mapping"])
        node_input = HttpNodeInput.model_validate_json(text)
        activity = HTTPJSONActivityInput.model_validate_json(text)
        assert node_input.model_dump(mode="json") == activity.model_dump(mode="json")
        assert node["activity_ref"] == HTTP_JSON_ACTIVITY_REF.model_dump(mode="json")


@pytest.mark.parametrize(
    "change",
    [
        {"execution_mode": "live"},
        {"fixture_digest": None},
        {"headers": {"x-demo": "1"}},
        {"path": "employees"},
        {"path": "//evil.example"},
        {"method": "TRACE"},
        {"method": "GET", "json_body": {"a": 1}},
        {"connection_id": ""},
    ],
)
def test_unsupported_http_input_is_rejected(change):
    node = next(n for n in loader.load("workflow.json")["nodes"] if n["node_id"] == "audit")
    value = {**node["input_mapping"], **change}
    with pytest.raises(ValidationError):
        HttpNodeInput.model_validate_json(json.dumps(value))


def test_status_only_output_shape():
    output = loader.load("api_responses.json")["step_output_fetch"]["values"]
    parsed = HttpNodeOutput.model_validate_json(json.dumps(output))
    assert re.fullmatch(r"http-[a-f0-9]{64}", parsed.operation_id)
    assert graph_operation_id("nf-" + "1" * 32, "fetch") == "nf-" + "1" * 32 + ":fetch"
    assert parsed.execution_mode == "mock"
