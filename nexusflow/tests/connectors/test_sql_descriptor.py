"""Offline SQL query authoring metadata; never a database dial test."""

import hashlib
import json

from jsonschema import Draft202012Validator

from nexusflow.modules.connectors.activity_descriptor import http_json_activity_descriptor
from nexusflow.modules.connectors.sql_descriptor import (
    SQL_QUERY_ACTIVITY_REF,
    SQLQueryDescriptorCatalog,
    sql_query_activity_artifact,
    sql_query_activity_descriptor,
)
from nexusflow.modules.project_versioning.canonical import canonical


def test_canonical_metadata_identity_is_deterministic_without_self_hash():
    artifact = sql_query_activity_artifact()
    document = json.loads(artifact)
    descriptor = sql_query_activity_descriptor()
    assert artifact == canonical(document).encode("utf-8")
    assert artifact == sql_query_activity_artifact()
    assert (
        descriptor.activity_ref.artifact_digest == "sha256:" + hashlib.sha256(artifact).hexdigest()
    )
    assert descriptor.activity_ref == SQL_QUERY_ACTIVITY_REF
    assert document["kind"] == "sql-query-activity-contract"
    assert document["activity_identity"] == {"activity_id": "nexus.sql.query", "version": "1.0.0"}
    assert "activity_ref" not in document["descriptor"]
    assert b'"artifact_digest"' not in artifact


def test_metadata_exposes_no_live_execution_claim():
    descriptor = sql_query_activity_descriptor()
    assert descriptor.connection_requirements == ("sql",)
    assert descriptor.runtime_requirements == ("connector.sql.query.v1",)
    assert descriptor.execution_policy.maximum_attempts == 1
    assert descriptor.execution_policy.timeout_seconds == 30
    assert descriptor.activity_ref != http_json_activity_descriptor().activity_ref
    for text in ("not implemented", "not Python code", "never business inputs"):
        assert text in descriptor.documentation
    catalog = SQLQueryDescriptorCatalog()
    assert not any(hasattr(catalog, name) for name in ("execute", "resolve", "publish", "search"))
    assert catalog.descriptor(SQL_QUERY_ACTIVITY_REF) == descriptor


def test_schemas_are_portable_and_reference_free():
    descriptor = sql_query_activity_descriptor()
    for schema in (
        descriptor.input_schema,
        descriptor.output_schema,
        descriptor.configuration_schema,
    ):
        Draft202012Validator.check_schema(schema)
        encoded = canonical(schema)
        assert not any(
            token in encoded for token in ('"$ref"', '"$defs"', '"$dynamicRef"', '"format"')
        )
