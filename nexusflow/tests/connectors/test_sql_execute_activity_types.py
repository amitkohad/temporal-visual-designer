"""SQL execute input/output contracts; no database dial."""

import pytest
from pydantic import ValidationError

from nexusflow.modules.connectors.sql_execute_activity_types import (
    SQLExecuteActivityInput,
    normalize_sql_execute_statement,
)

DIGEST = "sha256:" + "a" * 64


def mock_input(**changes):
    value = {
        "connection_id": "hr-db",
        "connection_revision": "v1",
        "execution_mode": "mock",
        "fixture_digest": DIGEST,
        "statement": "INSERT INTO employees (id, dept) VALUES (:id, :dept)",
        "parameters": {"id": 1, "dept": "engineering"},
        "idempotency_key": "hire-1",
        "max_rows_affected": 10000,
    }
    value.update(changes)
    return SQLExecuteActivityInput.model_validate(value, strict=True)


def test_accepts_write_and_ddl_statements():
    assert mock_input(statement="INSERT INTO t (a) VALUES (1)").statement.startswith("INSERT")
    assert mock_input(
        statement="UPDATE t SET a = :a WHERE id = :id", parameters={"a": 1, "id": 2}
    ).statement.startswith("UPDATE")
    assert mock_input(statement="DELETE FROM t WHERE id = :id", parameters={"id": 1}).statement.startswith(
        "DELETE"
    )
    assert mock_input(statement="CREATE TABLE IF NOT EXISTS t (id INT)").statement.startswith("CREATE")
    assert mock_input(statement="ALTER TABLE t ADD COLUMN name TEXT").statement.startswith("ALTER")
    assert mock_input(statement="DROP TABLE IF EXISTS t").statement.startswith("DROP")
    assert mock_input(statement="TRUNCATE TABLE t").statement.startswith("TRUNCATE")


@pytest.mark.parametrize(
    "statement",
    [
        "SELECT 1",
        "WITH x AS (SELECT 1) SELECT * FROM x",
        "CALL proc()",
        "EXEC proc",
        "BEGIN",
        "GRANT SELECT ON t TO u",
        "INSERT INTO t VALUES (1); DELETE FROM t",
        "PRAGMA table_info(t)",
    ],
)
def test_rejects_reads_and_unsafe_statements(statement):
    with pytest.raises((ValidationError, ValueError)):
        normalize_sql_execute_statement(statement)


def test_mock_requires_fixture_digest_and_live_forbids_it():
    with pytest.raises(ValidationError):
        mock_input(fixture_digest=None)
    with pytest.raises(ValidationError):
        SQLExecuteActivityInput.model_validate(
            {
                "connection_id": "hr-db",
                "connection_revision": "v1",
                "execution_mode": "live",
                "fixture_digest": DIGEST,
                "statement": "INSERT INTO t (a) VALUES (1)",
            },
            strict=True,
        )


def test_parameters_and_optional_idempotency_key():
    assert mock_input(parameters={"a": 1}).parameters == {"a": 1}
    assert mock_input(parameters=[1, "x"], idempotency_key=None).idempotency_key is None
