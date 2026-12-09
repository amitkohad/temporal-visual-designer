"""JSON map adapter applies pointer mappings; no network and no connections."""

import pytest

from nexusflow.modules.connectors.json_map_activity import JsonMapActivityAdapter
from nexusflow.modules.connectors.json_map_types import JsonMapError
from nexusflow.modules.project_versioning.canonical import digest

SOURCE = {"user": {"email": "a@example.test", "name": "Ada"}, "meta": {"role": "admin"}}
MAPPINGS = [
    {"source_path": "/user/email", "target_path": "/email"},
    {"source_path": "/user/name", "target_path": "/full_name"},
]
EXPECTED = {"email": "a@example.test", "full_name": "Ada"}


def test_live_transform_selects_and_renames_fields():
    adapter = JsonMapActivityAdapter()
    output = adapter.execute(
        "op-1",
        {
            "execution_mode": "live",
            "source": SOURCE,
            "mappings": MAPPINGS,
        },
    )
    assert output.operation_id == "op-1"
    assert output.execution_mode == "live"
    assert output.field_count == 2
    assert output.result == EXPECTED


def test_mock_pins_expected_result_digest():
    adapter = JsonMapActivityAdapter()
    expected_digest = digest(EXPECTED)
    output = adapter.execute(
        "op-1",
        {
            "execution_mode": "mock",
            "fixture_digest": expected_digest,
            "source": SOURCE,
            "mappings": MAPPINGS,
        },
    )
    assert output.result == EXPECTED
    assert output.execution_mode == "mock"


def test_mock_rejects_fixture_mismatch_and_missing_source():
    adapter = JsonMapActivityAdapter()
    with pytest.raises(JsonMapError) as mismatch:
        adapter.execute(
            "op-1",
            {
                "execution_mode": "mock",
                "fixture_digest": "sha256:" + "b" * 64,
                "source": SOURCE,
                "mappings": MAPPINGS,
            },
        )
    assert mismatch.value.code == "fixture_mismatch"
    with pytest.raises(JsonMapError) as missing:
        adapter.execute(
            "op-1",
            {
                "execution_mode": "live",
                "source": SOURCE,
                "mappings": [{"source_path": "/missing", "target_path": "/x"}],
            },
        )
    assert missing.value.code == "missing_source_path"


def test_invalid_request_for_bad_operation_id():
    adapter = JsonMapActivityAdapter()
    with pytest.raises(JsonMapError) as error:
        adapter.execute(
            "bad id!",
            {
                "execution_mode": "live",
                "source": {"a": 1},
                "mappings": [{"source_path": "/a", "target_path": "/b"}],
            },
        )
    assert error.value.code == "invalid_request"
