"""SQL execute mock fixtures and store; never fall back to a live database."""

from nexusflow.contracts.models import Scope
from nexusflow.modules.connectors.sql_execute_mock_admin import SQLExecuteMockFixtureAdmin
from nexusflow.modules.connectors.sql_execute_mock_admin_types import SQLExecuteMockFixtureWrite
from nexusflow.modules.connectors.sql_execute_mock_scenarios import sql_execute_scenario_digest
from nexusflow.modules.connectors.sql_execute_mock_store import MemorySQLExecuteMockStore
from nexusflow.modules.connectors.sql_execute_mock_types import SQLExecuteMockScenario

DEV = Scope(organization_id="acme", environment_id="dev")


class Authorization:
    def authorize(self, scope: Scope, permission: str, resource: str) -> str:
        return "admin"


def test_execute_fixture_digest_is_stable_and_admin_put_lists():
    store = MemorySQLExecuteMockStore()
    scenario = SQLExecuteMockScenario(
        scope=DEV,
        connection_id="hr-db",
        connection_revision="v1",
        expected_statement="DELETE FROM employees WHERE id = :id",
        expected_parameters={"id": 9},
        status="applied",
        rows_affected=1,
        expected_idempotency_key="retire-9",
    )
    first = sql_execute_scenario_digest(scenario)
    second = sql_execute_scenario_digest(scenario)
    assert first == second
    admin = SQLExecuteMockFixtureAdmin(store, Authorization())
    receipt = admin.put(
        DEV,
        "hr-db",
        "v1",
        SQLExecuteMockFixtureWrite(
            statement=scenario.expected_statement,
            parameters=scenario.expected_parameters,
            status="applied",
            rows_affected=1,
            idempotency_key="retire-9",
        ),
    )
    assert receipt.fixture_digest == first
    listed = admin.list(DEV, connection_id="hr-db")
    assert len(listed) == 1
    assert listed[0].fixture_digest == first
