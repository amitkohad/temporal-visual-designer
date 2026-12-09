"""Freshly authorized Dev SQL mock fixture administration."""

from nexusflow.contracts.models import Scope
from nexusflow.modules.connectors.sql_mock_admin_types import (
    SQLMockFixtureAdminError,
    SQLMockFixtureMetadata,
    SQLMockFixtureReceipt,
    SQLMockFixtureStore,
    SQLMockFixtureWrite,
)
from nexusflow.modules.connectors.sql_mock_types import SQLMockScenario
from nexusflow.modules.connectors.types import ConnectionError
from nexusflow.modules.identity_environments.types import IdentityError
from nexusflow.modules.project_versioning.types import ProjectAuthorization


class SQLMockFixtureAdmin:
    def __init__(self, store: SQLMockFixtureStore, authorization: ProjectAuthorization) -> None:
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
            raise SQLMockFixtureAdminError("forbidden") from error
        except Exception as error:
            raise SQLMockFixtureAdminError("unavailable") from error

    def put(
        self,
        scope: Scope,
        connection_id: str,
        connection_revision: str,
        request: SQLMockFixtureWrite,
    ) -> SQLMockFixtureReceipt:
        self._authorize(scope)
        try:
            if type(request) is not SQLMockFixtureWrite:
                request = SQLMockFixtureWrite.model_validate(
                    request.model_dump(mode="python")
                    if hasattr(request, "model_dump")
                    else request,
                    strict=True,
                )
            if request.row_count > request.max_rows:
                raise ValueError("row_count exceeds max_rows")
            scenario = SQLMockScenario(
                scope=scope,
                connection_id=connection_id,
                connection_revision=connection_revision,
                expected_statement=request.statement,
                expected_parameters=request.parameters,
                row_count=request.row_count,
                columns=request.columns,
                max_rows=request.max_rows,
                max_cell_chars=request.max_cell_chars,
            )
            return self.store.put(scenario)
        except SQLMockFixtureAdminError:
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
            raise SQLMockFixtureAdminError(code) from error  # type: ignore[arg-type]
        except Exception as error:
            raise SQLMockFixtureAdminError("invalid_request") from error

    def list(
        self, scope: Scope, *, connection_id: str | None = None, limit: int = 50
    ) -> tuple[SQLMockFixtureMetadata, ...]:
        self._authorize(scope)
        try:
            return self.store.list(scope, connection_id=connection_id, limit=limit)
        except ConnectionError as error:
            raise SQLMockFixtureAdminError(
                error.code if error.code in {"invalid_request", "unavailable"} else "unavailable"  # type: ignore[arg-type]
            ) from error
        except Exception as error:
            raise SQLMockFixtureAdminError("unavailable") from error
