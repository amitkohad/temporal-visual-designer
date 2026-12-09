"""SQL query input/output contracts; no database dial."""

import pytest
from pydantic import ValidationError

from nexusflow.modules.connectors.sql_activity_types import (
    SQLQueryActivityInput,
    normalize_sql_statement,
)

DIGEST = "sha256:" + "a" * 64


def mock_input(**changes):
    value = {
        "connection_id": "hr-db",
        "connection_revision": "v1",
        "execution_mode": "mock",
        "fixture_digest": DIGEST,
        "statement": "SELECT id FROM employees WHERE dept = :dept",
        "parameters": {"dept": "engineering"},
        "max_rows": 100,
        "max_cell_chars": 256,
    }
    value.update(changes)
    return SQLQueryActivityInput.model_validate(value, strict=True)


def test_accepts_select_and_with_statements():
    assert mock_input(statement="SELECT 1").statement == "SELECT 1"
    assert mock_input(statement="WITH x AS (SELECT 1) SELECT * FROM x").statement.startswith("WITH")


@pytest.mark.parametrize(
    "statement",
    [
        "INSERT INTO t VALUES (1)",
        "UPDATE t SET a=1",
        "DELETE FROM t",
        "DROP TABLE t",
        "SELECT 1; SELECT 2",
        "PRAGMA table_info(t)",
        "WITH x AS (SELECT 1) INSERT INTO t SELECT * FROM x",
        "WITH x AS (SELECT 1) UPDATE t SET a = 1",
        "SELECT id INTO OUTFILE '/tmp/x' FROM t",
        "SELECT * INTO TEMP TABLE dump FROM t",
    ],
)
def test_rejects_writes_and_multi_statement(statement):
    with pytest.raises((ValidationError, ValueError)):
        normalize_sql_statement(statement)


def test_mock_requires_fixture_digest_and_live_forbids_it():
    with pytest.raises(ValidationError):
        mock_input(fixture_digest=None)
    with pytest.raises(ValidationError):
        SQLQueryActivityInput.model_validate(
            {
                "connection_id": "hr-db",
                "connection_revision": "v1",
                "execution_mode": "live",
                "fixture_digest": DIGEST,
                "statement": "SELECT 1",
            },
            strict=True,
        )


def test_parameters_accept_object_or_array():
    assert mock_input(parameters={"a": 1}).parameters == {"a": 1}
    assert mock_input(parameters=[1, "x"]).parameters == [1, "x"]
