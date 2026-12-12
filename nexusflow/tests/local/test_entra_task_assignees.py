"""Hosted Dev Entra OID assignees (recorded/mocked); not live-tenant acceptance."""

from __future__ import annotations

import json
import os

import pytest

from nexusflow.apps.entra_pilot import (
    EntraPilotSettings,
    apply_entra_pilot_bootstrap,
    apply_entra_task_participant_grants,
    entra_assignee_scopes,
    entra_task_scope,
)
from nexusflow.apps.local_bootstrap import USER_ID, initialize, open_backend
from nexusflow.apps.local_tasks import LocalTaskAssignments, LocalTaskFields, enable_tasks
from nexusflow.contracts.models import Scope
from nexusflow.modules.human_tasks.forms import TaskFormService
from nexusflow.modules.human_tasks.service import TaskService
from nexusflow.modules.human_tasks.types import CreateTask
from nexusflow.modules.identity_environments.repository import SQLiteIdentityRepository
from nexusflow.modules.identity_environments.types import IdentityError
from nexusflow.tests.local.test_bootstrap import Runtime

LOCAL = Scope(organization_id="local-demo", environment_id="dev")
ENTRA_ORG = "pilot-org"
ENTRA = Scope(organization_id=ENTRA_ORG, environment_id="dev")
OBJECT = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
TENANT = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
SPA = "cccccccc-cccc-4ccc-8ccc-cccccccccccc"
OTHER = "dddddddd-dddd-4ddd-8ddd-dddddddddddd"


def _settings(*, authors: tuple[str, ...] = (OBJECT,)) -> EntraPilotSettings:
    return EntraPilotSettings(
        organization_id=ENTRA_ORG,
        directory_tenant_id=TENANT,
        spa_client_id=SPA,
        api_audience="api://nexus-flow-pilot",
        allowed_user_client_id=SPA,
        author_object_ids=authors,
    )


class Worker:
    def authorize(self, scope, permission, resource_id):
        return "worker"


class PassthroughDirectory:
    def resolve(self, scope, user_ids, group_ids):
        return tuple(user_ids)


def test_assignee_scopes_map_author_oids():
    assert entra_assignee_scopes(_settings()) == {ENTRA: frozenset({OBJECT})}
    assert entra_assignee_scopes(_settings(authors=())) == {}


def test_local_assignments_accept_entra_oids_and_reject_groups():
    resolver = LocalTaskAssignments(LOCAL, additional_scopes=entra_assignee_scopes(_settings()))
    assert resolver.resolve(LOCAL, (USER_ID,), ()) == (USER_ID,)
    assert resolver.resolve(ENTRA, (OBJECT, OBJECT), ()) == (OBJECT,)
    for scope, users, groups in (
        (ENTRA, (OTHER,), ()),
        (ENTRA, (OBJECT,), ("group",)),
        (ENTRA, (), ()),
        (Scope(organization_id="other", environment_id="dev"), (OBJECT,), ()),
        (LOCAL, (OBJECT,), ()),
    ):
        with pytest.raises(PermissionError):
            resolver.resolve(scope, users, groups)


def test_task_participant_grants_are_idempotent_and_do_not_restore_tombstones(tmp_path):
    initialize(tmp_path)
    enable_tasks(tmp_path)
    settings = _settings()
    identity = SQLiteIdentityRepository(tmp_path / "identity.db")
    try:
        apply_entra_pilot_bootstrap(identity, settings)
        apply_entra_task_participant_grants(identity, settings)
        apply_entra_task_participant_grants(identity, settings)
        grants = {grant.grant_id: grant for grant in identity.grants(entra_task_scope(settings))}
        grant_id = f"entra-task-participant-{OBJECT}"
        assert grants[grant_id].role == "task_participant"
        assert grants[grant_id].principal_id == OBJECT
        identity.revoke_grant(entra_task_scope(settings), grant_id, expected_revision=1)
        with pytest.raises(IdentityError):
            apply_entra_task_participant_grants(identity, settings)
        assert grant_id not in {
            grant.grant_id for grant in identity.grants(entra_task_scope(settings))
        }
    finally:
        identity.close()


def test_open_backend_wires_entra_assignees_when_configured(tmp_path, monkeypatch):
    initialize(tmp_path)
    enable_tasks(tmp_path)
    settings = _settings()
    monkeypatch.setenv("NEXUSFLOW_ENTRA_ORGANIZATION_ID", settings.organization_id)
    monkeypatch.setenv("NEXUSFLOW_ENTRA_TENANT_ID", settings.directory_tenant_id)
    monkeypatch.setenv("NEXUSFLOW_ENTRA_SPA_CLIENT_ID", settings.spa_client_id)
    monkeypatch.setenv("NEXUSFLOW_ENTRA_API_AUDIENCE", settings.api_audience)
    monkeypatch.setenv("NEXUSFLOW_ENTRA_AUTHOR_OBJECT_IDS", OBJECT)
    with open_backend(tmp_path, Runtime()) as backend:
        assert backend.task_assignments is not None
        assert backend.task_assignments.resolve(ENTRA, (OBJECT,), ()) == (OBJECT,)
        with pytest.raises(PermissionError):
            backend.task_assignments.resolve(ENTRA, (OTHER,), ())
        assert backend.task_assignments.resolve(LOCAL, (USER_ID,), ()) == (USER_ID,)
        grants = {grant.grant_id for grant in backend.identity.repository.grants(ENTRA)}
        assert f"entra-task-participant-{OBJECT}" in grants


def test_field_policy_allows_entra_actor_on_entra_scope(tmp_path):
    initialize(tmp_path)
    enable_tasks(tmp_path)
    core = TaskService(tmp_path / "tasks.db", Worker(), PassthroughDirectory())
    forms = TaskFormService(tmp_path / "tasks.db", Worker())
    try:
        task = core.create(
            ENTRA,
            CreateTask(
                run_id="run",
                node_invocation_id="approve",
                definition_revision="v1",
                rule="any_one",
                user_ids=(OBJECT,),
            ),
        )
        forms.bind(
            ENTRA,
            task.task_id,
            json.dumps(
                {
                    "schema_version": "0.1",
                    "form_id": "test",
                    "data_schema": {
                        "type": "object",
                        "properties": {"note": {"type": "string"}},
                        "additionalProperties": False,
                    },
                }
            ),
        )
        policy = LocalTaskFields(
            tmp_path, LOCAL, additional_scopes=entra_assignee_scopes(_settings())
        )
        access = policy.access(ENTRA, task.task_id, OBJECT)
        assert access.readable_fields == frozenset({"note"})
        with pytest.raises(PermissionError):
            policy.access(ENTRA, task.task_id, USER_ID)
        with pytest.raises(PermissionError):
            policy.access(LOCAL, task.task_id, OBJECT)
    finally:
        forms.close()
        core.close()


def test_without_entra_env_assignees_remain_local_only(tmp_path, monkeypatch):
    initialize(tmp_path)
    enable_tasks(tmp_path)
    for key in list(os.environ):
        if key.startswith("NEXUSFLOW_ENTRA_"):
            monkeypatch.delenv(key, raising=False)
    with open_backend(tmp_path, Runtime()) as backend:
        assert backend.task_assignments is not None
        assert backend.task_assignments.resolve(LOCAL, (USER_ID,), ()) == (USER_ID,)
        with pytest.raises(PermissionError):
            backend.task_assignments.resolve(ENTRA, (OBJECT,), ())
