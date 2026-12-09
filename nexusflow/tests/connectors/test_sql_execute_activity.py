"""SQL execute adapter maps mock fixtures; never dials a database."""

import pytest

from nexusflow.contracts.models import Scope
from nexusflow.modules.connectors.sql_execute_activity import SQLExecuteActivityAdapter
from nexusflow.modules.connectors.sql_execute_activity_types import SQLExecuteActivityError
from nexusflow.modules.connectors.sql_execute_mock_execution import SQLExecuteMockExecutor
from nexusflow.modules.connectors.sql_execute_mock_store import MemorySQLExecuteMockStore
from nexusflow.modules.connectors.sql_execute_mock_types import SQLExecuteMockScenario

DEV = Scope(organization_id="acme", environment_id="dev")


@pytest.mark.asyncio
async def test_adapter_returns_acceptance_metadata_from_exact_fixture():
    store = MemorySQLExecuteMockStore()
    scenario = SQLExecuteMockScenario(
        scope=DEV,
        connection_id="hr-db",
        connection_revision="v1",
        expected_statement="INSERT INTO employees (id, dept) VALUES (:id, :dept)",
        expected_parameters={"id": 1, "dept": "engineering"},
        status="applied",
        rows_affected=1,
        expected_idempotency_key="hire-1",
    )
    receipt = store.put(scenario)
    executor = SQLExecuteMockExecutor(store, authorize=lambda scope, connection_id: "tester")
    adapter = SQLExecuteActivityAdapter(mock=executor)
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
            "idempotency_key": "hire-1",
            "max_rows_affected": 10000,
        },
    )
    assert output.operation_id == "op-1"
    assert output.execution_mode == "mock"
    assert output.status == "applied"
    assert output.rows_affected == 1
    assert output.idempotency_key == "hire-1"
    assert not hasattr(output, "rows")


@pytest.mark.asyncio
async def test_adapter_rejects_live_and_fixture_mismatch():
    store = MemorySQLExecuteMockStore()
    scenario = SQLExecuteMockScenario(
        scope=DEV,
        connection_id="hr-db",
        connection_revision="v1",
        expected_statement="UPDATE t SET a = 1",
        expected_parameters={},
        status="already_applied",
        rows_affected=0,
    )
    receipt = store.put(scenario)
    adapter = SQLExecuteActivityAdapter(
        mock=SQLExecuteMockExecutor(store, authorize=lambda scope, connection_id: "tester")
    )
    with pytest.raises(SQLExecuteActivityError) as live:
        await adapter.execute(
            DEV,
            "op-1",
            {
                "connection_id": "hr-db",
                "connection_revision": "v1",
                "execution_mode": "live",
                "statement": "UPDATE t SET a = 1",
            },
        )
    assert live.value.code == "forbidden"
    with pytest.raises(SQLExecuteActivityError) as mismatch:
        await adapter.execute(
            DEV,
            "op-1",
            {
                "connection_id": "hr-db",
                "connection_revision": "v1",
                "execution_mode": "mock",
                "fixture_digest": receipt.fixture_digest,
                "statement": "UPDATE t SET a = 2",
                "parameters": {},
            },
        )
    assert mismatch.value.code == "fixture_mismatch"
