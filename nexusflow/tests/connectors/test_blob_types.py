"""Blob get/put business contracts reject unsafe keys and keep outputs summary-only."""

import pytest
from pydantic import ValidationError

from nexusflow.modules.connectors.blob_types import (
    BlobGetActivityInput,
    BlobGetActivityOutput,
    BlobPutActivityInput,
    BlobPutActivityOutput,
    normalize_object_key,
)

DIGEST = "sha256:" + "a" * 64


def get_input(**changes):
    value = {
        "connection_id": "docs",
        "connection_revision": "v1",
        "execution_mode": "live",
        "object_key": "folder/report.pdf",
    }
    return BlobGetActivityInput(**(value | changes))


def put_input(**changes):
    value = {
        "connection_id": "docs",
        "connection_revision": "v1",
        "execution_mode": "live",
        "object_key": "folder/report.pdf",
        "content_digest": DIGEST,
        "content_bytes": 12,
    }
    return BlobPutActivityInput(**(value | changes))


@pytest.mark.parametrize(
    "key",
    [
        "..",
        "../secret",
        "a/../b",
        "a/..",
        "folder\\..\\x",
        "..\\windows",
        "a/../../b",
    ],
)
def test_object_key_rejects_dot_dot_segments(key):
    with pytest.raises(ValueError):
        normalize_object_key(key)
    with pytest.raises(ValidationError):
        get_input(object_key=key)
    with pytest.raises(ValidationError):
        put_input(object_key=key)


@pytest.mark.parametrize("key", ["report.pdf", "folder/report.pdf", "a/b/c.txt", "x"])
def test_safe_object_keys_are_accepted(key):
    assert normalize_object_key(key) == key
    assert get_input(object_key=key).object_key == key
    assert put_input(object_key=key).object_key == key


def test_mock_mode_requires_fixture_digest_and_live_forbids_it():
    with pytest.raises(ValidationError):
        get_input(execution_mode="mock")
    with pytest.raises(ValidationError):
        put_input(execution_mode="mock")
    with pytest.raises(ValidationError):
        get_input(fixture_digest=DIGEST)
    with pytest.raises(ValidationError):
        put_input(fixture_digest=DIGEST)
    assert get_input(execution_mode="mock", fixture_digest=DIGEST).fixture_digest == DIGEST
    assert put_input(execution_mode="mock", fixture_digest=DIGEST).fixture_digest == DIGEST


def test_put_content_bytes_must_not_exceed_max_bytes():
    with pytest.raises(ValidationError):
        put_input(content_bytes=101, max_bytes=100)
    assert put_input(content_bytes=100, max_bytes=100).content_bytes == 100
    assert put_input(content_bytes=0, max_bytes=1).content_bytes == 0


def test_get_and_put_outputs_are_status_summaries_without_body():
    found = BlobGetActivityOutput(
        operation_id="op-1",
        execution_mode="mock",
        status="found",
        content_digest=DIGEST,
        content_bytes=4,
    )
    written = BlobPutActivityOutput(
        operation_id="op-1",
        execution_mode="mock",
        status="written",
        content_digest=DIGEST,
        content_bytes=4,
    )
    assert "body" not in found.model_dump() and "body" not in written.model_dump()
    assert set(found.model_dump()) == {
        "operation_id",
        "execution_mode",
        "status",
        "content_digest",
        "content_bytes",
        "content_type",
    }
    with pytest.raises(ValidationError):
        BlobGetActivityOutput.model_validate(
            {
                "operation_id": "op-1",
                "execution_mode": "mock",
                "status": "found",
                "content_digest": DIGEST,
                "content_bytes": 4,
                "body": b"secret",
            }
        )
    with pytest.raises(ValidationError):
        BlobPutActivityOutput(
            operation_id="op-1",
            execution_mode="mock",
            status="not_found",
        )


def test_non_found_and_non_written_omit_content_summary_fields():
    missing = BlobGetActivityOutput(
        operation_id="op-1", execution_mode="live", status="not_found"
    )
    conflict = BlobPutActivityOutput(
        operation_id="op-1", execution_mode="live", status="conflict"
    )
    assert missing.content_digest is None and missing.content_bytes is None
    assert conflict.content_digest is None and conflict.content_bytes is None
    with pytest.raises(ValidationError):
        BlobGetActivityOutput(
            operation_id="op-1",
            execution_mode="live",
            status="not_found",
            content_digest=DIGEST,
            content_bytes=1,
        )
    with pytest.raises(ValidationError):
        BlobPutActivityOutput(
            operation_id="op-1",
            execution_mode="live",
            status="conflict",
            content_digest=DIGEST,
            content_bytes=1,
        )
