"""Content-addressed blob get/put contract metadata, not executable Python artifacts."""

from typing import Any

from nexusflow.contracts.models import ActivityDescriptor, ActivityRef, DataSchema
from nexusflow.modules.connectors.blob_types import (
    OBJECT_KEY_PATTERN,
    BlobGetActivityInput,
    BlobGetActivityOutput,
    BlobPutActivityInput,
    BlobPutActivityOutput,
)
from nexusflow.modules.project_versioning.canonical import canonical, digest

_GET_ID = "nexus.blob.get"
_PUT_ID = "nexus.blob.put"
_VERSION = "1.0.0"

# Frozen content digests for Dev palette pins (ADR 0075). Not graph.v1 allow-list entries.
BLOB_GET_ACTIVITY_DIGEST = "sha256:a86f5944891a10d2f8a25056db4b0d4d446baa2be18d0ff4636cd13df1316106"
BLOB_PUT_ACTIVITY_DIGEST = "sha256:35381f3fdf0a66ebee30213fe51bca17aaa4f14df6c814b332ce788abaadebe1"

_GET_DOCUMENTATION = (
    "Configure an exact scoped blob connection revision, object key/path and explicit live or "
    "mock mode. Mock mode requires a pinned fixture digest and trusted Dev authorization; live "
    "mode forbids a fixture digest. max_bytes defaults to 1 MiB and may not exceed 4 MiB. Scope "
    "and operation identity come from trusted host context, never input. Output contains only "
    "operation ID, mode, closed status and content digest/size (optional content type); raw "
    "bytes are omitted. Metadata identity describes this versioned contract, not Python code or "
    "an executable package. Persistent fixture administration, live object-store SDKs, Temporal "
    "registration and graph.v1 widening remain separate."
)

_PUT_DOCUMENTATION = (
    "Configure an exact scoped blob connection revision, object key/path, content digest/size "
    "pin and explicit live or mock mode. Business input never carries raw payload bytes. Mock "
    "mode requires a pinned fixture digest; live mode forbids one. max_bytes defaults to 1 MiB "
    "and may not exceed 4 MiB; content_bytes must not exceed max_bytes. Output contains only "
    "operation ID, mode, closed status and content digest/size; raw bytes are omitted. Metadata "
    "identity describes this versioned contract, not Python code. Persistent fixture "
    "administration, live object-store SDKs, Temporal registration and graph.v1 widening remain "
    "separate."
)


def _mode_all_of() -> list[dict[str, Any]]:
    return [
        {
            "if": {
                "properties": {"execution_mode": {"const": "mock"}},
                "required": ["execution_mode"],
            },
            "then": {
                "required": ["fixture_digest"],
                "properties": {"fixture_digest": {"type": "string"}},
            },
            "else": {"properties": {"fixture_digest": {"type": "null"}}},
        }
    ]


def _get_input_schema() -> DataSchema:
    schema = BlobGetActivityInput.model_json_schema()
    schema["properties"]["object_key"]["pattern"] = OBJECT_KEY_PATTERN
    schema["allOf"] = _mode_all_of()
    return schema


def _put_input_schema() -> DataSchema:
    schema = BlobPutActivityInput.model_json_schema()
    schema["properties"]["object_key"]["pattern"] = OBJECT_KEY_PATTERN
    schema["allOf"] = _mode_all_of()
    return schema


def _get_metadata_definition() -> dict[str, Any]:
    return {
        "kind": "blob-get-activity-contract",
        "schema_version": "0.1",
        "adapter_contract_version": _VERSION,
        "activity_identity": {"activity_id": _GET_ID, "version": _VERSION},
        "descriptor": {
            "descriptor_schema_version": "0.1",
            "display_name": "Blob get",
            "category": "connectors",
            "description": "Download one object by key from a pinned blob connection or Dev fixture.",
            "input_schema": _get_input_schema(),
            "output_schema": BlobGetActivityOutput.model_json_schema(),
            "configuration_schema": {
                "type": "object",
                "properties": {},
                "additionalProperties": False,
            },
            "connection_requirements": ["blob"],
            "execution_policy": {"timeout_seconds": 30, "maximum_attempts": 1},
            "runtime_requirements": ["connector.blob.get.v1"],
            "documentation": _GET_DOCUMENTATION,
        },
    }


def _put_metadata_definition() -> dict[str, Any]:
    return {
        "kind": "blob-put-activity-contract",
        "schema_version": "0.1",
        "adapter_contract_version": _VERSION,
        "activity_identity": {"activity_id": _PUT_ID, "version": _VERSION},
        "descriptor": {
            "descriptor_schema_version": "0.1",
            "display_name": "Blob put",
            "category": "connectors",
            "description": "Upload one object by key to a pinned blob connection or Dev fixture.",
            "input_schema": _put_input_schema(),
            "output_schema": BlobPutActivityOutput.model_json_schema(),
            "configuration_schema": {
                "type": "object",
                "properties": {},
                "additionalProperties": False,
            },
            "connection_requirements": ["blob"],
            "execution_policy": {"timeout_seconds": 30, "maximum_attempts": 1},
            "runtime_requirements": ["connector.blob.put.v1"],
            "documentation": _PUT_DOCUMENTATION,
        },
    }


def blob_get_activity_artifact() -> bytes:
    return canonical(_get_metadata_definition()).encode("utf-8")


def blob_put_activity_artifact() -> bytes:
    return canonical(_put_metadata_definition()).encode("utf-8")


def blob_get_activity_descriptor() -> ActivityDescriptor:
    metadata = _get_metadata_definition()
    value = metadata["descriptor"]
    value["activity_ref"] = {
        **metadata["activity_identity"],
        "artifact_digest": digest(metadata),
    }
    descriptor = ActivityDescriptor.model_validate_json(canonical(value))
    if descriptor.activity_ref.artifact_digest != BLOB_GET_ACTIVITY_DIGEST:
        raise RuntimeError("blob get activity digest drifted from ADR 0075 pin")
    return descriptor


def blob_put_activity_descriptor() -> ActivityDescriptor:
    metadata = _put_metadata_definition()
    value = metadata["descriptor"]
    value["activity_ref"] = {
        **metadata["activity_identity"],
        "artifact_digest": digest(metadata),
    }
    descriptor = ActivityDescriptor.model_validate_json(canonical(value))
    if descriptor.activity_ref.artifact_digest != BLOB_PUT_ACTIVITY_DIGEST:
        raise RuntimeError("blob put activity digest drifted from ADR 0075 pin")
    return descriptor


def blob_get_activity_ref() -> ActivityRef:
    return blob_get_activity_descriptor().activity_ref


def blob_put_activity_ref() -> ActivityRef:
    return blob_put_activity_descriptor().activity_ref


class BlobDescriptorCatalog:
    """Descriptor-only lookup for blob get/put; no executable artifact resolver."""

    def descriptor(self, reference: ActivityRef) -> ActivityDescriptor | None:
        try:
            if type(reference) is not ActivityRef or any(
                type(value) is not str
                for value in (reference.activity_id, reference.version, reference.artifact_digest)
            ):
                return None
            selected = ActivityRef.model_validate(
                {
                    "activity_id": reference.activity_id,
                    "version": reference.version,
                    "artifact_digest": reference.artifact_digest,
                },
                strict=True,
            )
            for factory in (blob_get_activity_descriptor, blob_put_activity_descriptor):
                result = factory()
                if selected == result.activity_ref:
                    return result
            return None
        except Exception:
            return None
