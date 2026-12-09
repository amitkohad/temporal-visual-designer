"""SQL query adapter maps mock fixtures; never dials a database."""

import pytest

from nexusflow.contracts.models import Scope
from nexusflow.modules.connectors.sql_activity import SQLQueryActivityAdapter
from nexusflow.modules.connectors.sql_activity_types import SQLActivityError
from nexusflow.modules.connectors.sql_mock_admin_types import SQLMockFixtureWrite
from nexusflow.modules.connectors.sql_mock_execution import SQLMockExecutor
from nexusflow.modules.connectors.sql_mock_store import MemorySQLMockStore
from nexusflow.modules.connectors.sql_mock_types import SQLMockScenario

DEV = Scope(organization_id="acme", environment_id="dev")


@pytest.mark.asyncio
async def test_adapter_returns_summary_only_from_exact_fixture():
    store = MemorySQLMockStore()
    scenario = SQLMockScenario(
        scope=DEV,
        connection_id="hr-db",
        connection_revision="v1",
        expected_statement="SELECT id, email FROM employees WHERE dept = :dept",
        expected_parameters={"dept": "engineering"},
        row_count=2,
        columns=("id", "email"),
    )
    receipt = store.put(scenario)
    executor = SQLMockExecutor(store, authorize=lambda scope, connection_id: "tester")
    adapter = SQLQueryActivityAdapter(mock=executor)
    output = await adapter.execute(
        DEV,
        "op-1",
        {
            "connection_id": "hr-db",
            "connection_revision": "v1",
            "execution_mode": "mock",
            "fixture_digest": receipt.fixture_digest,
            "statement": scenario.expected_statement,
            "parameters": scenario.expected_parameters,
            "max_rows": 100,
            "max_cell_chars": 256,
        },
    )
    assert output.operation_id == "op-1"
    assert output.execution_mode == "mock"
    assert output.row_count == 2
    assert output.columns == ("id", "email")
    assert not hasattr(output, "rows")


@pytest.mark.asyncio
async def test_adapter_rejects_live_and_fixture_mismatch():
    store = MemorySQLMockStore()
    write = SQLMockFixtureWrite(
        statement="SELECT 1",
        parameters={},
        row_count=1,
        columns=("one",),
    )
    scenario = SQLMockScenario(
        scope=DEV,
        connection_id="hr-db",
        connection_revision="v1",
        expected_statement=write.statement,
        expected_parameters=write.parameters,
        row_count=write.row_count,
        columns=write.columns,
    )
    receipt = store.put(scenario)
    adapter = SQLQueryActivityAdapter(
        mock=SQLMockExecutor(store, authorize=lambda scope, connection_id: "tester")
    )
    with pytest.raises(SQLActivityError) as live:
        await adapter.execute(
            DEV,
            "op-1",
            {
                "connection_id": "hr-db",
                "connection_revision": "v1",
                "execution_mode": "live",
                "statement": "SELECT 1",
            },
        )
    assert live.value.code == "forbidden"
    with pytest.raises(SQLActivityError) as mismatch:
        await adapter.execute(
            DEV,
            "op-1",
            {
                "connection_id": "hr-db",
                "connection_revision": "v1",
                "execution_mode": "mock",
                "fixture_digest": receipt.fixture_digest,
                "statement": "SELECT 2",
                "parameters": {},
            },
        )
    assert mismatch.value.code == "fixture_mismatch"
