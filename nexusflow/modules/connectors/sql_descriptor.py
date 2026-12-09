"""Content-addressed SQL query authoring metadata; no live database capability."""

from typing import Any

from nexusflow.contracts.models import ActivityDescriptor, ActivityRef, DataSchema
from nexusflow.modules.connectors.sql_activity_types import (
    SQLQueryActivityInput,
    SQLQueryActivityOutput,
)
from nexusflow.modules.project_versioning.canonical import canonical, digest

_ACTIVITY_ID = "nexus.sql.query"
_VERSION = "1.0.0"
_DOCUMENTATION = (
    "Configure an exact scoped SQL connection revision, a parameterized READ statement, "
    "bound parameters, and result limits. Mock mode requires a pinned fixture digest and "
    "trusted Dev authorization; live mode forbids a fixture digest and is not implemented "
    "in this increment. Only single-statement SELECT/WITH queries are accepted; writes, DDL, "
    "and multi-statement text are rejected before any provider call. Parameters are a JSON "
    "object or array with tree/byte bounds matching HTTP JSON activity limits. Scope and "
    "operation identity come from trusted host context, never input. Credentials, DSNs with "
    "passwords, and connection strings are never business inputs. Output contains only "
    "operation ID, execution mode, row_count, and column names; raw row payloads are omitted "
    "from activity results. Metadata identity describes this versioned contract, not Python "
    "code, an executable package, or live database reachability. Current offline authoring "
    "supports literal inputs; general variable bindings, live driver dial, SQL execute/writes, "
    "graph.v1 activity widening, Temporal default registration beyond Dev mock, and production "
    "palette visibility remain separate."
)


def _input_schema() -> DataSchema:
    schema = SQLQueryActivityInput.model_json_schema()
    schema.pop("$defs", None)
    schema["properties"]["parameters"] = {
        "title": "Parameters",
        "description": "Named object or positional array; backend enforces tree and byte limits.",
        "anyOf": [
            {"type": "object", "additionalProperties": {}},
            {"type": "array", "items": {}},
        ],
        "default": {},
    }
    schema["properties"]["statement"].update(
        {
            "minLength": 1,
            "maxLength": 65536,
            "not": {"pattern": "\u0000"},
        }
    )
    for branch in schema["properties"]["fixture_digest"]["anyOf"]:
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
            "connection_id": "hr-db",
            "connection_revision": "fixture-v1",
            "execution_mode": "mock",
            "fixture_digest": "sha256:" + "a" * 64,
            "statement": "SELECT id, email FROM employees WHERE dept = :dept",
            "parameters": {"dept": "engineering"},
            "max_rows": 100,
            "max_cell_chars": 256,
        }
    ]
    return schema


def _metadata_definition() -> dict[str, Any]:
    return {
        "kind": "sql-query-activity-contract",
        "schema_version": "0.1",
        "adapter_contract_version": _VERSION,
        "activity_identity": {"activity_id": _ACTIVITY_ID, "version": _VERSION},
        "descriptor": {
            "descriptor_schema_version": "0.1",
            "display_name": "SQL query",
            "category": "connectors",
            "description": (
                "Run one parameterized READ query against a Dev mock fixture "
                "(live database egress is not implemented)."
            ),
            "input_schema": _input_schema(),
            "output_schema": SQLQueryActivityOutput.model_json_schema(),
            "configuration_schema": {
                "type": "object",
                "properties": {},
                "additionalProperties": False,
            },
            "connection_requirements": ["sql"],
            "execution_policy": {"timeout_seconds": 30, "maximum_attempts": 1},
            "runtime_requirements": ["connector.sql.query.v1"],
            "documentation": _DOCUMENTATION,
        },
    }


def sql_query_activity_artifact() -> bytes:
    """Return canonical UTF-8 metadata without executable source or package files."""
    return canonical(_metadata_definition()).encode("utf-8")


def sql_query_activity_descriptor() -> ActivityDescriptor:
    """Return fresh descriptor/schema objects with exact contract-content identity."""
    metadata = _metadata_definition()
    descriptor = metadata["descriptor"]
    descriptor["activity_ref"] = {
        **metadata["activity_identity"],
        "artifact_digest": digest(metadata),
    }
    return ActivityDescriptor.model_validate_json(canonical(descriptor))


# Content-addressed pin for Dev builtin / Designer (not a graph.v1 widen).
SQL_QUERY_ACTIVITY_REF = ActivityRef(
    activity_id=_ACTIVITY_ID,
    version=_VERSION,
    artifact_digest="sha256:07837ef0c11695e1fc3e3f50f243257d134ed141fc19fb64fef9c6d038dee34e",
)


class SQLQueryDescriptorCatalog:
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
            candidate = sql_query_activity_descriptor()
            if candidate.activity_ref == selected:
                return candidate
        except Exception:
            return None
        return None
