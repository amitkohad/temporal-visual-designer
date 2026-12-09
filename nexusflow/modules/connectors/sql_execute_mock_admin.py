"""Freshly authorized Dev SQL execute mock fixture administration."""

from nexusflow.contracts.models import Scope
from nexusflow.modules.connectors.sql_execute_mock_admin_types import (
    SQLExecuteMockFixtureAdminError,
    SQLExecuteMockFixtureMetadata,
    SQLExecuteMockFixtureReceipt,
    SQLExecuteMockFixtureStore,
    SQLExecuteMockFixtureWrite,
)
from nexusflow.modules.connectors.sql_execute_mock_types import SQLExecuteMockScenario
from nexusflow.modules.connectors.types import ConnectionError
from nexusflow.modules.identity_environments.types import IdentityError
from nexusflow.modules.project_versioning.types import ProjectAuthorization


class SQLExecuteMockFixtureAdmin:
    def __init__(
        self, store: SQLExecuteMockFixtureStore, authorization: ProjectAuthorization
    ) -> None:
        self.store = store
        self.authorization = authorization

    def _authorize(self, scope: Scope) -> str:
        try:
            return self.authorization.authorize(
                scope.model_copy(deep=True), "connection.manage", "connections"
            )
        except IdentityError:
            raise
        except PermissionError as error:
            raise SQLExecuteMockFixtureAdminError("forbidden") from error
        except Exception as error:
            raise SQLExecuteMockFixtureAdminError("unavailable") from error

    def put(
        self,
        scope: Scope,
        connection_id: str,
        connection_revision: str,
        request: SQLExecuteMockFixtureWrite,
    ) -> SQLExecuteMockFixtureReceipt:
        self._authorize(scope)
        try:
            if type(request) is not SQLExecuteMockFixtureWrite:
                request = SQLExecuteMockFixtureWrite.model_validate(
                    request.model_dump(mode="python")
                    if hasattr(request, "model_dump")
                    else request,
                    strict=True,
                )
            if request.rows_affected > request.max_rows_affected:
                raise ValueError("rows_affected exceeds max_rows_affected")
            scenario = SQLExecuteMockScenario(
                scope=scope,
                connection_id=connection_id,
                connection_revision=connection_revision,
                expected_statement=request.statement,
                expected_parameters=request.parameters,
                status=request.status,
                rows_affected=request.rows_affected,
                expected_idempotency_key=request.idempotency_key,
                max_rows_affected=request.max_rows_affected,
            )
            return self.store.put(scenario)
        except SQLExecuteMockFixtureAdminError:
            raise
        except ConnectionError as error:
            code = (
                error.code
                if error.code
                in {
                    "invalid_request",
                    "forbidden",
                    "not_found",
                    "conflict",
                    "limit_exceeded",
                    "unavailable",
                }
                else "unavailable"
            )
            raise SQLExecuteMockFixtureAdminError(code) from error  # type: ignore[arg-type]
        except Exception as error:
            raise SQLExecuteMockFixtureAdminError("invalid_request") from error

    def list(
        self, scope: Scope, *, connection_id: str | None = None, limit: int = 50
    ) -> tuple[SQLExecuteMockFixtureMetadata, ...]:
        self._authorize(scope)
        try:
            return self.store.list(scope, connection_id=connection_id, limit=limit)
        except ConnectionError as error:
            raise SQLExecuteMockFixtureAdminError(
                error.code
                if error.code in {"invalid_request", "unavailable"}
                else "unavailable"  # type: ignore[arg-type]
            ) from error
        except Exception as error:
            raise SQLExecuteMockFixtureAdminError("unavailable") from error
