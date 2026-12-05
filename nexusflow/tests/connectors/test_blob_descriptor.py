"""Offline blob get/put contract metadata; digests stay pinned to ADR 0075."""

import hashlib
import json
import subprocess
import sys
from pathlib import Path

import pytest
from jsonschema import Draft202012Validator

from nexusflow.contracts.models import ActivityRef
from nexusflow.modules.connectors.blob_descriptor import (
    BLOB_GET_ACTIVITY_DIGEST,
    BLOB_PUT_ACTIVITY_DIGEST,
    BlobDescriptorCatalog,
    blob_get_activity_artifact,
    blob_get_activity_descriptor,
    blob_get_activity_ref,
    blob_put_activity_artifact,
    blob_put_activity_descriptor,
    blob_put_activity_ref,
)

DIGEST = "sha256:" + "a" * 64


def get_live(**changes):
    value = {
        "connection_id": "docs",
        "connection_revision": "v1",
        "execution_mode": "live",
        "object_key": "folder/report.pdf",
    }
    value.update(changes)
    return value


def put_live(**changes):
    value = {
        "connection_id": "docs",
        "connection_revision": "v1",
        "execution_mode": "live",
        "object_key": "folder/report.pdf",
        "content_digest": DIGEST,
        "content_bytes": 12,
    }
    value.update(changes)
    return value


def test_get_and_put_digests_match_adr_pins_and_canonical_bytes():
    get_artifact = blob_get_activity_artifact()
    put_artifact = blob_put_activity_artifact()
    get_descriptor = blob_get_activity_descriptor()
    put_descriptor = blob_put_activity_descriptor()
    assert get_descriptor.activity_ref.artifact_digest == BLOB_GET_ACTIVITY_DIGEST
    assert put_descriptor.activity_ref.artifact_digest == BLOB_PUT_ACTIVITY_DIGEST
    assert (
        get_descriptor.activity_ref.artifact_digest
        == "sha256:" + hashlib.sha256(get_artifact).hexdigest()
    )
    assert (
        put_descriptor.activity_ref.artifact_digest
        == "sha256:" + hashlib.sha256(put_artifact).hexdigest()
    )
    assert blob_get_activity_ref() == get_descriptor.activity_ref
    assert blob_put_activity_ref() == put_descriptor.activity_ref
    assert get_artifact == blob_get_activity_artifact()
    assert put_artifact == blob_put_activity_artifact()


def test_digest_identity_is_stable_across_a_fresh_interpreter():
    script = (
        "import json;"
        "from nexusflow.modules.connectors.blob_descriptor import "
        "blob_get_activity_descriptor as g, blob_put_activity_descriptor as p;"
        "print(json.dumps("
        "[g().activity_ref.model_dump(mode='json'), p().activity_ref.model_dump(mode='json')],"
        "sort_keys=True))"
    )
    root = Path(__file__).parents[3]
    run = subprocess.run(
        [sys.executable, "-c", script], check=True, capture_output=True, text=True, cwd=root
    )
    here = json.dumps(
        [
            blob_get_activity_ref().model_dump(mode="json"),
            blob_put_activity_ref().model_dump(mode="json"),
        ],
        sort_keys=True,
    )
    assert run.stdout.strip() == here


def test_descriptors_are_metadata_only_with_summary_outputs():
    get_descriptor = blob_get_activity_descriptor()
    put_descriptor = blob_put_activity_descriptor()
    assert get_descriptor.display_name == "Blob get"
    assert put_descriptor.display_name == "Blob put"
    assert get_descriptor.connection_requirements == ("blob",)
    assert put_descriptor.connection_requirements == ("blob",)
    assert get_descriptor.runtime_requirements == ("connector.blob.get.v1",)
    assert put_descriptor.runtime_requirements == ("connector.blob.put.v1",)
    assert "body" not in get_descriptor.output_schema["properties"]
    assert "body" not in put_descriptor.output_schema["properties"]
    catalog = BlobDescriptorCatalog()
    assert not any(hasattr(catalog, name) for name in ("resolve", "search", "publish", "execute"))


@pytest.mark.parametrize(
    "value",
    [
        get_live(),
        get_live(execution_mode="mock", fixture_digest=DIGEST),
        get_live(max_bytes=1024, content_type="application/pdf"),
    ],
)
def test_valid_get_inputs_match_portable_schema(value):
    assert (
        list(Draft202012Validator(blob_get_activity_descriptor().input_schema).iter_errors(value))
        == []
    )


@pytest.mark.parametrize(
    "value",
    [
        put_live(),
        put_live(execution_mode="mock", fixture_digest=DIGEST),
        put_live(content_bytes=0, max_bytes=1),
    ],
)
def test_valid_put_inputs_match_portable_schema(value):
    assert (
        list(Draft202012Validator(blob_put_activity_descriptor().input_schema).iter_errors(value))
        == []
    )


@pytest.mark.parametrize(
    "value",
    [
        get_live(execution_mode="mock"),
        get_live(fixture_digest=DIGEST),
        get_live(object_key="../secret"),
        get_live(object_key="a/../b"),
    ],
)
def test_invalid_get_combinations_are_schema_rejected(value):
    assert list(
        Draft202012Validator(blob_get_activity_descriptor().input_schema).iter_errors(value)
    )


@pytest.mark.parametrize(
    "field,value",
    [("activity_id", "other"), ("version", "2.0.0"), ("artifact_digest", DIGEST)],
)
def test_catalog_requires_exact_get_and_put_identity(field, value):
    catalog = BlobDescriptorCatalog()
    for reference in (blob_get_activity_ref(), blob_put_activity_ref()):
        values = reference.model_dump()
        values[field] = value
        assert catalog.descriptor(ActivityRef(**values)) is None
    assert catalog.descriptor(blob_get_activity_ref()) is not None
    assert catalog.descriptor(blob_put_activity_ref()) is not None
