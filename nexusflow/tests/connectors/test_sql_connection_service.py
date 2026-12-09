"""SQL connection service maps driver/host/database; never email SMTP fields."""

from datetime import UTC, datetime
from unittest.mock import Mock

from nexusflow.contracts.models import Scope
from nexusflow.modules.connectors.sql_connection_service import SQLConnectionService
from nexusflow.modules.connectors.sql_connection_types import (
    SQLConnectionMetadata,
    SQLConnectionRepository,
    SQLConnectionWrite,
)
from nexusflow.modules.project_versioning.canonical import digest

SCOPE = Scope(organization_id="acme", environment_id="dev")


def request() -> SQLConnectionWrite:
    return SQLConnectionWrite.model_validate(
        {
            "driver": "postgres",
            "host": "db.example.test",
            "port": 5432,
            "database": "hr",
            "secret_reference": "sql-login",
        },
        strict=True,
    )


def metadata() -> SQLConnectionMetadata:
    return SQLConnectionMetadata(
        scope=SCOPE,
        connection_id="hr-db",
        connection_revision="v1",
        revision=1,
        driver="postgres",
        definition_digest=digest(request().model_dump(mode="json")),
        has_secret_reference=True,
        actor_id="administrator",
        created_at=datetime(2026, 12, 9, tzinfo=UTC).isoformat(),
    )


class Authorization:
    def authorize(self, scope, permission, resource_id):
        return "administrator"


def test_put_forwards_sql_driver_fields_not_email_copy():
    repository = Mock(spec=SQLConnectionRepository)
    repository.put.return_value = metadata()
    service = SQLConnectionService(repository, Authorization())
    result = service.put(SCOPE, "hr-db", "v1", request())
    assert result.driver == "postgres"
    assert result.connection_id == "hr-db"
    snapshot = repository.put.call_args.args[3]
    assert isinstance(snapshot, SQLConnectionWrite)
    assert snapshot.driver == "postgres"
    assert snapshot.host == "db.example.test"
    assert snapshot.database == "hr"
    assert not hasattr(snapshot, "smtp_host")
    assert not hasattr(snapshot, "transport")
