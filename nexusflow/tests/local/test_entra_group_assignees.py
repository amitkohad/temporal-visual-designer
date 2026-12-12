"""Hosted Dev Entra group assignees via recorded Graph; not live-tenant acceptance."""

from __future__ import annotations

import os

import pytest

from nexusflow.apps.entra_pilot import (
    EntraPilotSettings,
    apply_entra_pilot_bootstrap,
    apply_entra_task_participant_grants,
    entra_assignee_groups,
    entra_assignee_scopes,
    entra_scope_tenants,
    load_entra_pilot_settings,
)
from nexusflow.apps.local_bootstrap import USER_ID, initialize, open_backend
from nexusflow.apps.local_tasks import LocalTaskAssignments, enable_tasks
from nexusflow.contracts.models import Scope
from nexusflow.modules.human_tasks.service import TaskService
from nexusflow.modules.human_tasks.types import CreateTask
from nexusflow.modules.identity_environments.repository import SQLiteIdentityRepository
from nexusflow.tests.local.test_bootstrap import Runtime

LOCAL = Scope(organization_id="local-demo", environment_id="dev")
ENTRA = Scope(organization_id="pilot-org", environment_id="dev")
OBJECT = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
OTHER = "dddddddd-dddd-4ddd-8ddd-dddddddddddd"
GROUP = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee"
UNKNOWN_GROUP = "ffffffff-ffff-4fff-8fff-ffffffffffff"
TENANT = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
SPA = "cccccccc-cccc-4ccc-8ccc-cccccccccccc"


def _settings(*, groups: tuple[str, ...] = (GROUP,)) -> EntraPilotSettings:
    return EntraPilotSettings(
        organization_id="pilot-org",
        directory_tenant_id=TENANT,
        spa_client_id=SPA,
        api_audience="api://nexus-flow-pilot",
        allowed_user_client_id=SPA,
        author_object_ids=(OBJECT, OTHER),
        assignee_group_ids=groups,
        graph_client_id=SPA,
        graph_client_secret="test-secret",
    )


class RecordedGroups:
    def __init__(self, memberships: dict[str, frozenset[str]]) -> None:
        self.memberships = memberships
        self.fail = False

    def groups(self, directory_tenant_id: str, object_id: str) -> frozenset[str]:
        assert directory_tenant_id == TENANT
        if self.fail:
            raise RuntimeError("Directory membership unavailable")
        return self.memberships.get(object_id, frozenset())


def test_load_assignee_group_ids_from_env():
    settings = load_entra_pilot_settings(
        environ={
            "NEXUSFLOW_ENTRA_ORGANIZATION_ID": "pilot-org",
            "NEXUSFLOW_ENTRA_TENANT_ID": TENANT,
            "NEXUSFLOW_ENTRA_SPA_CLIENT_ID": SPA,
            "NEXUSFLOW_ENTRA_API_AUDIENCE": "api://nexus-flow-pilot",
            "NEXUSFLOW_ENTRA_AUTHOR_OBJECT_IDS": OBJECT,
            "NEXUSFLOW_ENTRA_ASSIGNEE_GROUP_IDS": f"{GROUP},{UNKNOWN_GROUP}",
        }
    )
    assert settings is not None
    assert settings.assignee_group_ids == (GROUP, UNKNOWN_GROUP)


def test_group_expansion_among_authors_fail_closed():
    settings = _settings()
    resolver = LocalTaskAssignments(
        LOCAL,
        additional_scopes=entra_assignee_scopes(settings),
        allowed_groups=entra_assignee_groups(settings),
        scope_tenants=entra_scope_tenants(settings),
        group_resolver=RecordedGroups({OBJECT: frozenset({GROUP})}),
    )
    assert resolver.resolve(ENTRA, (), (GROUP,)) == (OBJECT,)
    assert resolver.resolve(ENTRA, (OTHER,), (GROUP,)) == (OTHER, OBJECT)
    with pytest.raises(PermissionError):
        resolver.resolve(ENTRA, (), (UNKNOWN_GROUP,))
    with pytest.raises(PermissionError):
        LocalTaskAssignments(
            LOCAL,
            additional_scopes=entra_assignee_scopes(settings),
            allowed_groups=entra_assignee_groups(settings),
            scope_tenants=entra_scope_tenants(settings),
            group_resolver=None,
        ).resolve(ENTRA, (), (GROUP,))
    failing = LocalTaskAssignments(
        LOCAL,
        additional_scopes=entra_assignee_scopes(settings),
        allowed_groups=entra_assignee_groups(settings),
        scope_tenants=entra_scope_tenants(settings),
        group_resolver=RecordedGroups({OBJECT: frozenset({GROUP})}),
    )
    failing._group_resolver.fail = True  # type: ignore[union-attr]
    with pytest.raises(PermissionError):
        failing.resolve(ENTRA, (), (GROUP,))


def test_group_participant_grants_and_revocation(tmp_path):
    initialize(tmp_path)
    enable_tasks(tmp_path)
    settings = _settings()
    identity = SQLiteIdentityRepository(tmp_path / "identity.db")
    try:
        apply_entra_pilot_bootstrap(identity, settings)
        apply_entra_task_participant_grants(identity, settings)
        apply_entra_task_participant_grants(identity, settings)
        grants = {grant.grant_id: grant for grant in identity.grants(ENTRA)}
        assert grants[f"entra-task-group-{GROUP}"].principal_kind == "group"
        assert grants[f"entra-task-group-{GROUP}"].principal_id == GROUP
        assert grants[f"entra-task-participant-{OBJECT}"].principal_id == OBJECT
    finally:
        identity.close()


def test_open_backend_wires_groups_only_when_graph_configured(tmp_path, monkeypatch):
    initialize(tmp_path)
    enable_tasks(tmp_path)
    monkeypatch.setenv("NEXUSFLOW_ENTRA_ORGANIZATION_ID", "pilot-org")
    monkeypatch.setenv("NEXUSFLOW_ENTRA_TENANT_ID", TENANT)
    monkeypatch.setenv("NEXUSFLOW_ENTRA_SPA_CLIENT_ID", SPA)
    monkeypatch.setenv("NEXUSFLOW_ENTRA_API_AUDIENCE", "api://nexus-flow-pilot")
    monkeypatch.setenv("NEXUSFLOW_ENTRA_AUTHOR_OBJECT_IDS", f"{OBJECT},{OTHER}")
    monkeypatch.setenv("NEXUSFLOW_ENTRA_ASSIGNEE_GROUP_IDS", GROUP)
    # Without Graph credentials, group assignment stays fail-closed.
    for key in ("NEXUSFLOW_ENTRA_GRAPH_CLIENT_ID", "NEXUSFLOW_ENTRA_GRAPH_CLIENT_SECRET"):
        monkeypatch.delenv(key, raising=False)
    with open_backend(tmp_path, Runtime()) as backend:
        assert backend.task_assignments is not None
        with pytest.raises(PermissionError):
            backend.task_assignments.resolve(ENTRA, (), (GROUP,))
        assert backend.task_assignments.resolve(ENTRA, (OBJECT,), ()) == (OBJECT,)


def test_group_assignment_creates_eligible_snapshot(tmp_path):
    settings = _settings()
    groups = RecordedGroups({OBJECT: frozenset({GROUP}), OTHER: frozenset()})
    assignments = LocalTaskAssignments(
        LOCAL,
        additional_scopes=entra_assignee_scopes(settings),
        allowed_groups=entra_assignee_groups(settings),
        scope_tenants=entra_scope_tenants(settings),
        group_resolver=groups,
    )

    class Worker:
        def authorize(self, scope, permission, resource_id):
            return "worker"

    service = TaskService(tmp_path / "tasks.db", Worker(), assignments)
    try:
        task = service.create(
            ENTRA,
            CreateTask(
                run_id="run",
                node_invocation_id="approval",
                definition_revision="v1",
                rule="any_one",
                group_ids=(GROUP,),
            ),
        )
        assert task.eligible_approver_ids == (OBJECT,)
    finally:
        service.close()


def test_local_demo_still_rejects_groups_without_entra(tmp_path, monkeypatch):
    initialize(tmp_path)
    enable_tasks(tmp_path)
    for key in list(os.environ):
        if key.startswith("NEXUSFLOW_ENTRA_"):
            monkeypatch.delenv(key, raising=False)
    with open_backend(tmp_path, Runtime()) as backend:
        assert backend.task_assignments is not None
        assert backend.task_assignments.resolve(LOCAL, (USER_ID,), ()) == (USER_ID,)
        with pytest.raises(PermissionError):
            backend.task_assignments.resolve(LOCAL, (), (GROUP,))
