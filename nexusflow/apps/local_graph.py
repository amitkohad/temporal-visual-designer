"""Explicit `graph.v1` runtime profile for the local launcher (ADR 0073, mock-only).

Enabling it adds the graph start journal and the graph interpreter worker beside the proof
worker. It requires the synthetic task and mock-fixture profiles (approvals and the built-in
HTTP mock) and creates no secret, grant, connection or live egress: the graph HTTP activity
reads only the Dev mock fixture store. Loading is read-only and never repairs state.
"""

import json
import sqlite3
from collections.abc import Iterator
from contextlib import closing, contextmanager
from pathlib import Path
from typing import Any, Literal
from uuid import UUID

from pydantic import TypeAdapter, field_validator

from nexusflow.apps.local_bootstrap import LocalSettings, load_settings
from nexusflow.apps.local_mocks import load_mock_fixture_profile
from nexusflow.apps.local_tasks import load_task_profile
from nexusflow.apps.persistent_http_mocks import open_persistent_http_mock_activities
from nexusflow.contracts.graph import HTTP_JSON_CAPABILITY
from nexusflow.contracts.models import Contract, Identifier, Scope
from nexusflow.modules.connectors.temporal_graph_mocks import GraphHTTPJSONMockActivities
from nexusflow.modules.durable_runtime.graph_starts import SQLiteGraphStartRepository

_MARKER = "graph-runtime.json"
_DATABASE = "graph-starts.db"
_WORKLOAD = "local-graph-worker"
GRAPH_CAPABILITIES: frozenset[str] = frozenset({HTTP_JSON_CAPABILITY})


class LocalGraphProfile(Contract):
    schema_version: Literal["0.1"] = "0.1"
    profile: Literal["local-demo-graph-v1"] = "local-demo-graph-v1"
    installation_id: str
    scope: Scope
    starts_database: Literal["graph-starts.db"] = "graph-starts.db"

    @field_validator("installation_id")
    @classmethod
    def canonical_uuid(cls, value: str) -> str:
        if str(UUID(value)) != value:
            raise ValueError("Installation ID must be a canonical UUID")
        return value

    @field_validator("scope")
    @classmethod
    def dev_only(cls, value: Scope) -> Scope:
        if value.environment_id != "dev":
            raise ValueError("The local graph runtime supports only Dev")
        return value


class LocalGraphWorkerAuthorization:
    """Worker authorization for mock dispatch: exact Dev scope, `worker.execute` only."""

    def __init__(self, scope: Scope) -> None:
        if scope.environment_id != "dev":
            raise ValueError("The local graph worker supports only Dev")
        self.scope = Scope.model_validate(
            {"organization_id": scope.organization_id, "environment_id": scope.environment_id},
            strict=True,
        )

    def authorize(self, scope: Scope, permission: str, resource_id: str) -> str:
        if scope != self.scope or permission != "worker.execute":
            raise PermissionError("Local graph worker access denied")
        TypeAdapter(Identifier).validate_python(resource_id, strict=True)
        return _WORKLOAD


def _unique(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
    result: dict[str, Any] = {}
    for key, value in pairs:
        if key in result:
            raise ValueError
        result[key] = value
    return result


def _constant(_value: str) -> None:
    raise ValueError


def load_graph_profile(directory: Path, settings: LocalSettings) -> LocalGraphProfile | None:
    marker = directory / _MARKER
    database = directory / _DATABASE
    related = (database, directory / (_DATABASE + "-wal"), directory / (_DATABASE + "-shm"))
    if marker.is_symlink() or any(path.is_symlink() for path in related):
        raise ValueError("Invalid local graph runtime paths; preserve existing state") from None
    if not marker.exists():
        if any(path.exists() for path in related):
            raise ValueError(
                "Incomplete local graph runtime initialization; preserve existing state"
            )
        return None
    try:
        with marker.open("rb") as stream:
            encoded = stream.read(16385)
        if len(encoded) > 16384:
            raise ValueError
        document = json.loads(encoded, object_pairs_hook=_unique, parse_constant=_constant)
        if type(document) is not dict or document.keys() != {
            "schema_version",
            "profile",
            "installation_id",
            "scope",
            "starts_database",
        }:
            raise ValueError
        profile = LocalGraphProfile.model_validate(document, strict=True)
        expected = Scope(organization_id=settings.organization_id, environment_id="dev")
        if profile.installation_id != settings.installation_id or profile.scope != expected:
            raise ValueError
    except Exception:
        raise ValueError("Invalid local graph runtime profile; preserve existing state") from None
    if load_task_profile(directory, settings) is None or (
        load_mock_fixture_profile(directory, settings) is None
    ):
        raise ValueError("The graph runtime requires the task and mock fixture profiles")
    if not database.is_file():
        raise ValueError("Missing local graph start database; preserve existing state") from None
    try:
        with closing(sqlite3.connect(database.resolve().as_uri() + "?mode=ro", uri=True)) as db:
            found = db.execute(
                "SELECT 1 FROM sqlite_master WHERE type='table' AND name='graph_runtime_starts'"
            ).fetchone()
        if found is None:
            raise ValueError
    except Exception:
        raise ValueError("Invalid local graph start database; preserve existing state") from None
    return profile


def enable_graph(directory: Path) -> LocalGraphProfile:
    """Caller holds the installation lock. Prerequisite profiles are never created here."""
    settings = load_settings(directory)
    existing = load_graph_profile(directory, settings)
    if existing is not None:
        return existing
    if load_task_profile(directory, settings) is None:
        raise ValueError("Enable the task profile before the graph runtime")
    if load_mock_fixture_profile(directory, settings) is None:
        raise ValueError("Enable the mock fixture profile before the graph runtime")
    scope = Scope(organization_id=settings.organization_id, environment_id="dev")
    profile = LocalGraphProfile(installation_id=settings.installation_id, scope=scope)
    SQLiteGraphStartRepository(directory / profile.starts_database).close()
    # Marker last: incomplete creation remains visible and is never silently fixed.
    with (directory / _MARKER).open("x", encoding="utf-8") as stream:
        stream.write(profile.model_dump_json(indent=2))
    return profile


@contextmanager
def open_graph_http_activities(
    directory: Path,
    profile: LocalGraphProfile,
    namespace: str,
    task_queue: str,
    settings: LocalSettings,
) -> Iterator[GraphHTTPJSONMockActivities]:
    """Graph HTTP mock dispatch bound to the worker queue over the read-only fixture store."""
    mock = load_mock_fixture_profile(directory, settings)
    if mock is None or mock.scope != profile.scope:
        raise ValueError("The graph runtime requires the mock fixture profile")
    with open_persistent_http_mock_activities(
        directory / mock.fixtures_database,
        LocalGraphWorkerAuthorization(profile.scope),
        profile.scope,
        namespace,
        task_queue,
        dev_scopes=(profile.scope,),
        activities=GraphHTTPJSONMockActivities,
    ) as activities:
        assert isinstance(activities, GraphHTTPJSONMockActivities)
        yield activities
