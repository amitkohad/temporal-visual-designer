"""Content-addressed SQL execute authoring metadata; no live database capability."""

from typing import Any

from nexusflow.contracts.models import ActivityDescriptor, ActivityRef, DataSchema
from nexusflow.modules.connectors.sql_execute_activity_types import (
    SQLExecuteActivityInput,
    SQLExecuteActivityOutput,
)
from nexusflow.modules.project_versioning.canonical import canonical, digest

_ACTIVITY_ID = "nexus.sql.execute"
_VERSION = "1.0.0"
_DOCUMENTATION = (
    "Configure an exact scoped SQL connection revision, a parameterized write or "
    "DDL-safe execute statement, bound parameters, optional idempotency_key, and "
    "max_rows_affected. Mock mode requires a pinned fixture digest and trusted Dev "
    "authorization; live mode forbids a fixture digest and is not implemented in this "
    "increment. Accepted heads are INSERT/UPDATE/DELETE/MERGE/REPLACE/TRUNCATE/"
    "CREATE/ALTER/DROP. SELECT/WITH belong on nexus.sql.query. CALL/EXEC, transaction "
    "control, session/pragma statements, GRANT/REVOKE, and multi-statement text are "
    "rejected before any provider call. Retries reuse the trusted host operation_id; "
    "prefer IF NOT EXISTS/IF EXISTS DDL and natural-key DML or an idempotency_key. "
    "Parameters are a JSON object or array with tree/byte bounds matching HTTP JSON "
    "activity limits. Scope and operation identity come from trusted host context, "
    "never input. Credentials, DSNs with passwords, and connection strings are never "
    "business inputs. Output contains only operation ID, execution mode, status "
    "(applied/already_applied/rejected/ambiguous), rows_affected, and optional echoed "
    "idempotency_key — no result-set payloads. Metadata identity describes this "
    "versioned contract, not Python code, an executable package, or live database "
    "reachability. Current offline authoring supports literal inputs; general variable "
    "bindings, live driver dial, graph.v1 activity widening, Temporal default "
    "registration beyond Dev mock, and production palette visibility remain separate."
)


def _input_schema() -> DataSchema:
    schema = SQLExecuteActivityInput.model_json_schema()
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
            "statement": "INSERT INTO employees (id, dept) VALUES (:id, :dept)",
            "parameters": {"id": 1, "dept": "engineering"},
            "idempotency_key": "hire-1",
            "max_rows_affected": 10000,
        }
    ]
    return schema


def _metadata_definition() -> dict[str, Any]:
    return {
        "kind": "sql-execute-activity-contract",
        "schema_version": "0.1",
        "adapter_contract_version": _VERSION,
        "activity_identity": {"activity_id": _ACTIVITY_ID, "version": _VERSION},
        "descriptor": {
            "descriptor_schema_version": "0.1",
            "display_name": "SQL execute",
            "category": "connectors",
            "description": (
                "Run one parameterized write or DDL-safe execute against a Dev mock "
                "fixture (live database egress is not implemented)."
            ),
            "input_schema": _input_schema(),
            "output_schema": SQLExecuteActivityOutput.model_json_schema(),
            "configuration_schema": {
                "type": "object",
                "properties": {},
                "additionalProperties": False,
            },
            "connection_requirements": ["sql"],
            "execution_policy": {"timeout_seconds": 30, "maximum_attempts": 1},
            "runtime_requirements": ["connector.sql.execute.v1"],
            "documentation": _DOCUMENTATION,
        },
    }


def sql_execute_activity_artifact() -> bytes:
    """Return canonical UTF-8 metadata without executable source or package files."""
    return canonical(_metadata_definition()).encode("utf-8")


def sql_execute_activity_descriptor() -> ActivityDescriptor:
    """Return fresh descriptor/schema objects with exact contract-content identity."""
    metadata = _metadata_definition()
    descriptor = metadata["descriptor"]
    descriptor["activity_ref"] = {
        **metadata["activity_identity"],
        "artifact_digest": digest(metadata),
    }
    return ActivityDescriptor.model_validate_json(canonical(descriptor))


# Content-addressed pin for Dev builtin / Designer (not a graph.v1 widen).
SQL_EXECUTE_ACTIVITY_REF = ActivityRef(
    activity_id=_ACTIVITY_ID,
    version=_VERSION,
    artifact_digest="sha256:6fdc0fb99c8fe605b87e8adb716775d70143f3a35bd5e7363ec12bb12a26b534",
)


class SQLExecuteDescriptorCatalog:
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
            candidate = sql_execute_activity_descriptor()
            if candidate.activity_ref == selected:
                return candidate
        except Exception:
            return None
        return None
