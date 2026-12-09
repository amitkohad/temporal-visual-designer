"""In-memory immutable SQL execute mock fixtures for Dev; never dials a database."""

from threading import RLock

from nexusflow.contracts.models import Scope
from nexusflow.modules.connectors.sql_execute_mock_admin_types import (
    SQLExecuteMockFixtureMetadata,
    SQLExecuteMockFixtureReceipt,
)
from nexusflow.modules.connectors.sql_execute_mock_scenarios import (
    checked_sql_execute_scenario,
    sql_execute_scenario_digest,
    sql_execute_scenario_document,
)
from nexusflow.modules.connectors.sql_execute_mock_types import (
    SQLExecuteMockError,
    SQLExecuteMockScenario,
)
from nexusflow.modules.connectors.types import ConnectionError


class MemorySQLExecuteMockStore:
    def __init__(self, maximum_fixtures_per_scope: int = 200) -> None:
        if type(maximum_fixtures_per_scope) is not int or maximum_fixtures_per_scope < 1:
            raise ValueError("Fixture quota must be positive")
        self.maximum_fixtures_per_scope = maximum_fixtures_per_scope
        self._lock = RLock()
        self._items: dict[
            tuple[str, str, str, str, str], tuple[SQLExecuteMockScenario, str, int]
        ] = {}

    @staticmethod
    def _key(
        scope: Scope, connection_id: str, connection_revision: str, fixture_digest: str
    ) -> tuple[str, str, str, str, str]:
        return (
            scope.organization_id,
            scope.environment_id,
            connection_id,
            connection_revision,
            fixture_digest,
        )

    def put(self, value: SQLExecuteMockScenario) -> SQLExecuteMockFixtureReceipt:
        try:
            scenario = checked_sql_execute_scenario(value)
            digest = sql_execute_scenario_digest(scenario)
            encoded = sql_execute_scenario_document(scenario)
            stored_bytes = len(encoded.encode("utf-8"))
        except SQLExecuteMockError as error:
            raise ConnectionError(error.code, "Invalid SQL execute mock fixture") from error
        except Exception as error:
            raise ConnectionError(
                "invalid_request", "Invalid SQL execute mock fixture"
            ) from error
        key = self._key(
            scenario.scope, scenario.connection_id, scenario.connection_revision, digest
        )
        with self._lock:
            existing = self._items.get(key)
            if existing is not None:
                if existing[1] != encoded:
                    raise ConnectionError(
                        "conflict", "SQL execute mock fixture digest conflict"
                    )
                return SQLExecuteMockFixtureReceipt(
                    scope=scenario.scope,
                    connection_id=scenario.connection_id,
                    connection_revision=scenario.connection_revision,
                    fixture_digest=digest,
                    stored_bytes=existing[2],
                )
            scope_count = sum(
                1
                for item_key in self._items
                if item_key[0] == scenario.scope.organization_id
                and item_key[1] == scenario.scope.environment_id
            )
            if scope_count >= self.maximum_fixtures_per_scope:
                raise ConnectionError(
                    "limit_exceeded", "SQL execute mock fixture quota reached"
                )
            self._items[key] = (scenario, encoded, stored_bytes)
        return SQLExecuteMockFixtureReceipt(
            scope=scenario.scope,
            connection_id=scenario.connection_id,
            connection_revision=scenario.connection_revision,
            fixture_digest=digest,
            stored_bytes=stored_bytes,
        )

    def get(
        self,
        scope: Scope,
        connection_id: str,
        connection_revision: str,
        fixture_digest: str,
    ) -> SQLExecuteMockScenario | None:
        key = self._key(scope, connection_id, connection_revision, fixture_digest)
        with self._lock:
            item = self._items.get(key)
        return None if item is None else item[0]

    def list(
        self,
        scope: Scope,
        *,
        connection_id: str | None = None,
        limit: int = 50,
    ) -> tuple[SQLExecuteMockFixtureMetadata, ...]:
        if type(limit) is not int or not 1 <= limit <= 50:
            raise ConnectionError(
                "invalid_request", "Invalid SQL execute mock fixture pagination"
            )
        with self._lock:
            rows = [
                SQLExecuteMockFixtureMetadata(
                    scope=scenario.scope,
                    connection_id=scenario.connection_id,
                    connection_revision=scenario.connection_revision,
                    fixture_digest=digest,
                    stored_bytes=stored_bytes,
                )
                for (org, env, cid, _rev, digest), (scenario, _doc, stored_bytes) in sorted(
                    self._items.items()
                )
                if org == scope.organization_id
                and env == scope.environment_id
                and (connection_id is None or cid == connection_id)
            ]
        return tuple(rows[:limit])
