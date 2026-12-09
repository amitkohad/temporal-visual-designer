"""SQL mock fixtures and store; never fall back to a live database."""

from nexusflow.contracts.models import Scope
from nexusflow.modules.connectors.sql_mock_admin import SQLMockFixtureAdmin
from nexusflow.modules.connectors.sql_mock_admin_types import SQLMockFixtureWrite
from nexusflow.modules.connectors.sql_mock_scenarios import sql_scenario_digest
from nexusflow.modules.connectors.sql_mock_store import MemorySQLMockStore
from nexusflow.modules.connectors.sql_mock_types import SQLMockScenario

DEV = Scope(organization_id="acme", environment_id="dev")


class Authorization:
    def authorize(self, scope: Scope, permission: str, resource: str) -> str:
        return "admin"


def test_fixture_digest_is_stable_and_admin_put_lists():
    store = MemorySQLMockStore()
    scenario = SQLMockScenario(
        scope=DEV,
        connection_id="hr-db",
        connection_revision="v1",
        expected_statement="SELECT id FROM employees",
        expected_parameters={},
        row_count=0,
        columns=("id",),
    )
    first = sql_scenario_digest(scenario)
    second = sql_scenario_digest(scenario)
    assert first == second
    admin = SQLMockFixtureAdmin(store, Authorization())
    receipt = admin.put(
        DEV,
        "hr-db",
        "v1",
        SQLMockFixtureWrite(
            statement=scenario.expected_statement,
            parameters={},
            row_count=0,
            columns=("id",),
        ),
    )
    assert receipt.fixture_digest == first
    listed = admin.list(DEV, connection_id="hr-db")
    assert len(listed) == 1
    assert listed[0].fixture_digest == first
