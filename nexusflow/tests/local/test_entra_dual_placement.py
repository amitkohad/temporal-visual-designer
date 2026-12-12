"""Hosted Dev Entra Temporal dual-placement (colocated); not live-tenant acceptance."""

from __future__ import annotations

import os

import pytest
from fastapi.testclient import TestClient

from nexusflow.apps.api import create_app
from nexusflow.apps.entra_pilot import (
    ColocatedDevPlacementRepository,
    EntraPilotSettings,
    apply_entra_pilot_bootstrap,
    colocated_dev_placement,
)
from nexusflow.apps.local_bootstrap import initialize, open_backend
from nexusflow.apps.local_tasks import LocalTaskWorkerAuthorization, enable_tasks
from nexusflow.contracts.models import Scope
from nexusflow.modules.durable_runtime.human_completions import SQLiteCompletionJournal
from nexusflow.modules.durable_runtime.task_creation import TaskCreationActivities
from nexusflow.modules.human_tasks.service import TaskService
from nexusflow.modules.human_tasks.types import CreateTask
from nexusflow.modules.identity_environments.repository import SQLiteIdentityRepository
from nexusflow.modules.identity_environments.types import Environment
from nexusflow.tests.local.test_bootstrap import Runtime

LOCAL = Scope(organization_id="local-demo", environment_id="dev")
ENTRA = Scope(organization_id="pilot-org", environment_id="dev")
OBJECT = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
TENANT = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
SPA = "cccccccc-cccc-4ccc-8ccc-cccccccccccc"


def _settings() -> EntraPilotSettings:
    return EntraPilotSettings(
        organization_id="pilot-org",
        directory_tenant_id=TENANT,
        spa_client_id=SPA,
        api_audience="api://nexus-flow-pilot",
        allowed_user_client_id=SPA,
        author_object_ids=(OBJECT,),
    )


def test_colocated_dev_placement_shares_transport():
    local = Environment(LOCAL, "nf-local-dev", "nf-local-dev-worker")
    colocated = colocated_dev_placement(local, "pilot-org")
    assert colocated.scope == ENTRA
    assert colocated.temporal_namespace == local.temporal_namespace
    assert colocated.task_queue == local.task_queue
    with pytest.raises(ValueError):
        colocated_dev_placement(local, "local-demo")
    with pytest.raises(ValueError):
        colocated_dev_placement(
            Environment(
                Scope(organization_id="local-demo", environment_id="prod"),
                "ns",
                "queue",
            ),
            "pilot-org",
        )


def test_repository_overlay_rewrites_entra_dev_only(tmp_path):
    initialize(tmp_path)
    settings = _settings()
    identity = SQLiteIdentityRepository(tmp_path / "identity.db")
    try:
        apply_entra_pilot_bootstrap(identity, settings)
        local_dev = next(
            item
            for item in identity.environments("local-demo")
            if item.scope.environment_id == "dev"
        )
        raw_entra = next(
            item
            for item in identity.environments("pilot-org")
            if item.scope.environment_id == "dev"
        )
        assert raw_entra.temporal_namespace != local_dev.temporal_namespace
        overlay = ColocatedDevPlacementRepository(
            identity,
            organization_id="pilot-org",
            namespace=local_dev.temporal_namespace,
            queue=local_dev.task_queue,
        )
        overlaid = next(
            item for item in overlay.environments("pilot-org") if item.scope.environment_id == "dev"
        )
        assert overlaid.temporal_namespace == local_dev.temporal_namespace
        assert overlaid.task_queue == local_dev.task_queue
        # Persisted unique rows remain distinct.
        still_raw = next(
            item
            for item in identity.environments("pilot-org")
            if item.scope.environment_id == "dev"
        )
        assert still_raw.temporal_namespace == raw_entra.temporal_namespace
        uat = next(
            item for item in overlay.environments("pilot-org") if item.scope.environment_id == "uat"
        )
        assert uat.temporal_namespace != local_dev.temporal_namespace
    finally:
        identity.close()


def test_open_backend_returns_colocated_entra_placement(tmp_path, monkeypatch):
    initialize(tmp_path)
    enable_tasks(tmp_path)
    monkeypatch.setenv("NEXUSFLOW_ENTRA_ORGANIZATION_ID", "pilot-org")
    monkeypatch.setenv("NEXUSFLOW_ENTRA_TENANT_ID", TENANT)
    monkeypatch.setenv("NEXUSFLOW_ENTRA_SPA_CLIENT_ID", SPA)
    monkeypatch.setenv("NEXUSFLOW_ENTRA_API_AUDIENCE", "api://nexus-flow-pilot")
    monkeypatch.setenv("NEXUSFLOW_ENTRA_AUTHOR_OBJECT_IDS", OBJECT)
    with open_backend(tmp_path, Runtime()) as backend:
        local_dev = next(
            item
            for item in backend.identity.repository.environments("local-demo")
            if item.scope.environment_id == "dev"
        )
        entra_dev = next(
            item
            for item in backend.identity.repository.environments("pilot-org")
            if item.scope.environment_id == "dev"
        )
        assert entra_dev.temporal_namespace == local_dev.temporal_namespace
        assert entra_dev.task_queue == local_dev.task_queue
        assert entra_dev.scope == ENTRA


def test_worker_and_task_creation_accept_entra_scope(tmp_path):
    class Client:
        namespace = "nf-local"

        class service_client:
            class config:
                target_host = "127.0.0.1:7233"

    worker = LocalTaskWorkerAuthorization(LOCAL, additional_scopes=(ENTRA,))
    assert worker.authorize(ENTRA, "task.create", "invocation") == "local-task-worker"
    with pytest.raises(PermissionError):
        worker.authorize(
            Scope(organization_id="other", environment_id="dev"), "task.create", "invocation"
        )

    class Directory:
        def resolve(self, scope, user_ids, group_ids):
            return tuple(user_ids)

    tasks = TaskService(tmp_path / "tasks.db", worker, Directory())
    journal = SQLiteCompletionJournal(tmp_path / "completions.db")
    try:
        activities = TaskCreationActivities(
            tasks, journal, Client(), LOCAL, additional_scopes=(ENTRA,)
        )
        assert activities.scopes == frozenset({LOCAL, ENTRA})
        created = tasks.create(
            ENTRA,
            CreateTask(
                run_id="run",
                node_invocation_id="approval",
                definition_revision="rel",
                rule="any_one",
                user_ids=(OBJECT,),
            ),
        )
        assert created.scope == ENTRA
    finally:
        tasks.close()
        journal.close()


def test_without_entra_runtime_stays_single_placement(tmp_path, monkeypatch):
    initialize(tmp_path)
    enable_tasks(tmp_path)
    for key in list(os.environ):
        if key.startswith("NEXUSFLOW_ENTRA_"):
            monkeypatch.delenv(key, raising=False)
    with open_backend(tmp_path, Runtime()) as backend:
        orgs = {
            item.scope.organization_id
            for item in backend.identity.repository.environments("local-demo")
        }
        assert orgs == {"local-demo"}
        browser = TestClient(create_app(backend)).get("/api/v1/auth/browser").json()
        assert browser.get("enabled") is False
