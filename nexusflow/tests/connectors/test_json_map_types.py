"""JSON map input/output contracts; pure transform, no network."""

import pytest
from pydantic import ValidationError

from nexusflow.modules.connectors.json_map_types import (
    JsonMapActivityInput,
    normalize_json_pointer,
    read_pointer,
    write_pointer,
)

DIGEST = "sha256:" + "a" * 64


def mock_input(**changes):
    value = {
        "execution_mode": "mock",
        "fixture_digest": DIGEST,
        "source": {"user": {"email": "a@example.test", "name": "Ada"}},
        "mappings": [
            {"source_path": "/user/email", "target_path": "/email"},
            {"source_path": "/user/name", "target_path": "/full_name"},
        ],
    }
    value.update(changes)
    return JsonMapActivityInput.model_validate(value, strict=True)


def test_accepts_multi_segment_pointers_and_escapes():
    assert normalize_json_pointer("/user/email") == "/user/email"
    assert normalize_json_pointer("/a~1b/c~0d") == "/a~1b/c~0d"
    document = {"a/b": {"c~d": 1}}
    assert read_pointer(document, "/a~1b/c~0d") == 1
    target: dict = {}
    write_pointer(target, "/nested/value", 2)
    assert target == {"nested": {"value": 2}}


@pytest.mark.parametrize(
    "pointer",
    ["", "user", "//", "/a//b", "/~2", "/a/~", " /a"],
)
def test_rejects_invalid_pointers(pointer):
    with pytest.raises(ValueError):
        normalize_json_pointer(pointer)


def test_mock_requires_fixture_digest_and_live_forbids_it():
    with pytest.raises(ValidationError):
        mock_input(fixture_digest=None)
    with pytest.raises(ValidationError):
        JsonMapActivityInput.model_validate(
            {
                "execution_mode": "live",
                "fixture_digest": DIGEST,
                "source": {"a": 1},
                "mappings": [{"source_path": "/a", "target_path": "/b"}],
            },
            strict=True,
        )


def test_duplicate_targets_rejected():
    with pytest.raises(ValidationError):
        mock_input(
            mappings=[
                {"source_path": "/user/email", "target_path": "/email"},
                {"source_path": "/user/name", "target_path": "/email"},
            ]
        )


def test_source_must_be_object():
    with pytest.raises(ValidationError):
        mock_input(source=["not", "object"])
