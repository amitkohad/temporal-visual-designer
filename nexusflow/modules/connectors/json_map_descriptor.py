"""Content-addressed JSON map contract metadata; not an executable artifact."""

from typing import Any

from nexusflow.contracts.models import ActivityDescriptor, ActivityRef, DataSchema
from nexusflow.modules.connectors.json_map_types import (
    POINTER_PATTERN,
    JsonMapActivityInput,
    JsonMapActivityOutput,
)
from nexusflow.modules.project_versioning.canonical import canonical, digest

_ACTIVITY_ID = "nexus.json.map"
_VERSION = "1.0.0"
_DOCUMENTATION = (
    "Map selected JSON Pointer paths from a source object into a new result object. "
    "Pure and deterministic: no connection, credentials, or network. Mock mode requires "
    "a fixture digest equal to the canonical expected result digest; live mode forbids a "
    "fixture digest and still performs only the local transform. At most 50 mappings; "
    "source and result share HTTP JSON structural bounds (depth 32, 10,000 nodes, 1 MiB). "
    "Missing source paths fail closed. Scope and operation identity come from trusted host "
    "context, never business inputs. Metadata identity describes this versioned contract, "
    "not Python code. Temporal registration and graph.v1 widening remain separate."
)


def _pointer_property(title: str) -> dict[str, Any]:
    return {
        "title": title,
        "type": "string",
        "minLength": 1,
        "maxLength": 1024,
        "pattern": POINTER_PATTERN,
    }


def _input_schema() -> DataSchema:
    schema = JsonMapActivityInput.model_json_schema()
    schema.pop("$defs", None)
    schema["properties"]["source"] = {
        "title": "Source",
        "description": "JSON object to reshape; backend enforces tree and byte limits.",
        "type": "object",
        "additionalProperties": {},
    }
    schema["properties"]["mappings"] = {
        "title": "Mappings",
        "type": "array",
        "minItems": 1,
        "maxItems": 50,
        "items": {
            "title": "JsonFieldMapping",
            "type": "object",
            "additionalProperties": False,
            "required": ["source_path", "target_path"],
            "properties": {
                "source_path": _pointer_property("Source Path"),
                "target_path": _pointer_property("Target Path"),
            },
        },
    }
    for branch in schema["properties"]["fixture_digest"].get("anyOf", []):
        if branch.get("type") == "string":
            branch["pattern"] = r"^sha256:[a-f0-9]{64}$(?![\s\S])"
    schema["allOf"] = [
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
    schema["examples"] = [
        {
            "execution_mode": "mock",
            "fixture_digest": "sha256:" + "a" * 64,
            "source": {"user": {"email": "a@example.test", "name": "Ada"}},
            "mappings": [
                {"source_path": "/user/email", "target_path": "/email"},
                {"source_path": "/user/name", "target_path": "/full_name"},
            ],
        }
    ]
    return schema


def _output_schema() -> DataSchema:
    schema = JsonMapActivityOutput.model_json_schema()
    schema.pop("$defs", None)
    schema["properties"]["result"] = {
        "title": "Result",
        "description": "Mapped JSON object; backend enforces tree and byte limits.",
        "type": "object",
        "additionalProperties": {},
    }
    return schema


def _metadata_definition() -> dict[str, Any]:
    return {
        "kind": "json-map-activity-contract",
        "schema_version": "0.1",
        "adapter_contract_version": _VERSION,
        "activity_identity": {"activity_id": _ACTIVITY_ID, "version": _VERSION},
        "descriptor": {
            "descriptor_schema_version": "0.1",
            "display_name": "JSON map",
            "category": "connectors",
            "description": (
                "Select, rename, and map JSON Pointer paths into a new object "
                "(pure Dev transform; mock expected-result digest optional pin)."
            ),
            "input_schema": _input_schema(),
            "output_schema": _output_schema(),
            "configuration_schema": {
                "type": "object",
                "properties": {},
                "additionalProperties": False,
            },
            "connection_requirements": [],
            "execution_policy": {"timeout_seconds": 30, "maximum_attempts": 1},
            "runtime_requirements": ["connector.json.map.v1"],
            "documentation": _DOCUMENTATION,
        },
    }


def json_map_activity_artifact() -> bytes:
    """Return canonical UTF-8 metadata without executable source or package files."""
    return canonical(_metadata_definition()).encode("utf-8")


def json_map_activity_descriptor() -> ActivityDescriptor:
    """Return fresh descriptor/schema objects with exact contract-content identity."""
    metadata = _metadata_definition()
    value = metadata["descriptor"]
    value["activity_ref"] = {
        **metadata["activity_identity"],
        "artifact_digest": digest(metadata),
    }
    return ActivityDescriptor.model_validate_json(canonical(value))


def json_map_activity_ref() -> ActivityRef:
    return json_map_activity_descriptor().activity_ref


# Content-addressed pin for Dev builtin / Designer (not a graph.v1 widen).
JSON_MAP_ACTIVITY_REF = ActivityRef(
    activity_id=_ACTIVITY_ID,
    version=_VERSION,
    artifact_digest="sha256:756d2a602df6a369bdef013533500b66a1950eac5794f75eda7bb3fe5ed0a2c5",
)


class JsonMapDescriptorCatalog:
    """Exact metadata lookup only; intentionally no executable artifact resolver."""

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
            candidate = json_map_activity_descriptor()
            if candidate.activity_ref == selected:
                return candidate
        except Exception:
            return None
        return None
