"""Explicit local `graph.v1` profile: prerequisites, strict loading and backend composition."""

import json
import sqlite3

import pytest

from nexusflow.apps import local
from nexusflow.apps.local_bootstrap import initialize, open_backend
from nexusflow.apps.local_graph import (
    GRAPH_CAPABILITIES,
    LocalGraphWorkerAuthorization,
    enable_graph,
    load_graph_profile,
)
from nexusflow.apps.local_mocks import enable_mock_fixtures
from nexusflow.apps.local_tasks import enable_tasks
from nexusflow.contracts.models import Scope
from nexusflow.tests.local.test_bootstrap import Runtime

MARKER = "graph-runtime.json"
DATABASE = "graph-starts.db"
SCOPE = Scope(organization_id="local-demo", environment_id="dev")


def prepared(tmp_path):
    settings = initialize(tmp_path)
    enable_tasks(tmp_path)
    enable_mock_fixtures(tmp_path)
    return settings


def snapshot(directory):
    return {path.name: path.read_bytes() for path in directory.iterdir() if path.is_file()}


def test_disabled_by_default_creates_nothing_and_backend_has_no_graph_runtime(tmp_path):
    settings = initialize(tmp_path)
    before = snapshot(tmp_path)
    assert load_graph_profile(tmp_path, settings) is None
    assert snapshot(tmp_path) == before
    with open_backend(tmp_path, Runtime()) as backend:
        assert backend.graph_starts is None and backend.graph_capabilities == frozenset()
    assert not (tmp_path / MARKER).exists() and not (tmp_path / DATABASE).exists()


@pytest.mark.parametrize("missing", ["tasks", "mocks"])
def test_enable_requires_task_and_mock_fixture_profiles_and_creates_nothing(tmp_path, missing):
    initialize(tmp_path)
    if missing != "tasks":
        enable_tasks(tmp_path)
    if missing != "mocks":
        enable_mock_fixtures(tmp_path)
    with pytest.raises(ValueError, match="Enable the"):
        enable_graph(tmp_path)
    assert not (tmp_path / MARKER).exists() and not (tmp_path / DATABASE).exists()


def test_enable_is_idempotent_and_loads_read_only(tmp_path):
    settings = prepared(tmp_path)
    profile = enable_graph(tmp_path)
    assert profile.scope == SCOPE and profile.installation_id == settings.installation_id
    marker = (tmp_path / MARKER).read_bytes()
    assert enable_graph(tmp_path) == profile
    assert (tmp_path / MARKER).read_bytes() == marker
    before = snapshot(tmp_path)
    assert load_graph_profile(tmp_path, settings) == profile
    assert snapshot(tmp_path) == before
    assert "secret" not in marker.decode().lower()


def test_graph_backend_requires_the_owned_temporal_runtime(tmp_path):
    prepared(tmp_path)
    enable_graph(tmp_path)
    with pytest.raises(ValueError, match="owned Temporal runtime"):
        with open_backend(tmp_path, Runtime()):
            pass


def test_enabled_backend_uses_graph_capabilities_with_the_owned_gateway(tmp_path):
    from nexusflow.apps.api_backend import TemporalRuntimeGateway
    from nexusflow.modules.durable_runtime.temporal_starts import SQLiteDispatchJournal

    prepared(tmp_path)
    enable_graph(tmp_path)
    journal = SQLiteDispatchJournal(tmp_path / "dispatch.db")
    try:
        gateway = TemporalRuntimeGateway(lambda placement: None, journal)  # type: ignore[arg-type]
        with open_backend(tmp_path, gateway) as backend:
            assert backend.graph_starts is not None
            assert backend.graph_capabilities == GRAPH_CAPABILITIES
            assert backend.mock_fixtures is not None
    finally:
        journal.close()


def test_loader_is_strict_and_never_repairs(tmp_path):
    settings = prepared(tmp_path)
    enable_graph(tmp_path)
    marker = tmp_path / MARKER
    original = marker.read_bytes()

    marker.write_text(json.dumps({**json.loads(original), "extra": 1}))
    with pytest.raises(ValueError, match="Invalid local graph runtime profile"):
        load_graph_profile(tmp_path, settings)

    marker.write_bytes(original)
    database = tmp_path / DATABASE
    saved = database.read_bytes()
    database.unlink()
    with pytest.raises(ValueError, match="Missing local graph start database"):
        load_graph_profile(tmp_path, settings)
    assert not database.exists()

    sqlite3.connect(database).close()
    with pytest.raises(ValueError, match="Invalid local graph start database"):
        load_graph_profile(tmp_path, settings)
    database.write_bytes(saved)
    assert load_graph_profile(tmp_path, settings) is not None

    marker.unlink()
    with pytest.raises(ValueError, match="Incomplete local graph runtime"):
        load_graph_profile(tmp_path, settings)
    assert database.exists()


def test_loader_rejects_foreign_installation_and_missing_prerequisites(tmp_path):
    settings = prepared(tmp_path)
    enable_graph(tmp_path)
    marker = tmp_path / MARKER
    document = json.loads(marker.read_bytes())
    marker.write_text(
        json.dumps({**document, "installation_id": "00000000-0000-4000-8000-000000000000"})
    )
    with pytest.raises(ValueError, match="Invalid local graph runtime profile"):
        load_graph_profile(tmp_path, settings)
    marker.write_text(json.dumps(document))
    (tmp_path / "human-tasks.json").unlink()
    with pytest.raises(ValueError):
        load_graph_profile(tmp_path, settings)


def test_worker_authorization_is_exact_dev_scope_and_execute_only():
    authorization = LocalGraphWorkerAuthorization(SCOPE)
    assert authorization.authorize(SCOPE, "worker.execute", "hr-api") == "local-graph-worker"
    for scope, permission in (
        (SCOPE, "run.start"),
        (SCOPE, "connection.manage"),
        (Scope(organization_id="other", environment_id="dev"), "worker.execute"),
        (Scope(organization_id="local-demo", environment_id="uat"), "worker.execute"),
    ):
        with pytest.raises(PermissionError):
            authorization.authorize(scope, permission, "hr-api")
    with pytest.raises(ValueError):
        LocalGraphWorkerAuthorization(Scope(organization_id="local-demo", environment_id="uat"))


def test_cli_enable_graph_is_explicit_and_idempotent(tmp_path, capsys):
    prepared(tmp_path)
    capsys.readouterr()
    assert local.main(["enable-graph", "--state-dir", str(tmp_path)]) == 0
    first = json.loads(capsys.readouterr().out)
    assert first == {
        "profile": "local-demo",
        "graph_v1": "enabled",
        "organization_id": "local-demo",
        "environment_id": "dev",
    }
    marker = (tmp_path / MARKER).read_bytes()
    assert local.main(["enable-graph", "--state-dir", str(tmp_path)]) == 0
    assert json.loads(capsys.readouterr().out) == first
    assert (tmp_path / MARKER).read_bytes() == marker


def test_cli_enable_graph_without_prerequisites_fails_privately(tmp_path, capsys):
    initialize(tmp_path)
    capsys.readouterr()
    assert local.main(["enable-graph", "--state-dir", str(tmp_path)]) == 2
    assert not (tmp_path / MARKER).exists()
    assert str(tmp_path) not in capsys.readouterr().out
