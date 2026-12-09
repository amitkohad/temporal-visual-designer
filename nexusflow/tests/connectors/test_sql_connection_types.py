"""SQL connection metadata contracts; no DNS or dial."""

import pytest
from pydantic import ValidationError

from nexusflow.modules.connectors.sql_connection_types import SQLConnectionWrite


def test_accepts_canonical_sql_definition():
    write = SQLConnectionWrite.model_validate(
        {
            "driver": "postgres",
            "host": "db.example.test",
            "port": 5432,
            "database": "hr",
            "secret_reference": "sql-login",
        },
        strict=True,
    )
    assert write.connector_type == "sql"
    assert write.host == "db.example.test"
    assert write.secret_reference == "sql-login"


@pytest.mark.parametrize(
    "payload",
    [
        {"driver": "oracle", "host": "db.example.test", "database": "hr"},
        {"driver": "postgres", "host": "not a host", "database": "hr"},
        {"driver": "postgres", "host": "db.example.test", "database": "../etc"},
        {"driver": "postgres", "host": "user:pass@db.example.test", "database": "hr"},
    ],
)
def test_rejects_invalid_definitions(payload):
    with pytest.raises(ValidationError):
        SQLConnectionWrite.model_validate(payload, strict=True)
