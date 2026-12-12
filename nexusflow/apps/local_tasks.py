"""Explicit synthetic local human-task profile; never a production directory.

When Hosted Dev Entra pilot settings list author object IDs, those OIDs may also
be resolved as Dev assignees on the Entra organization scope. Group resolution and
live Microsoft directory lookups remain out of scope for this profile.
"""

import sqlite3
from collections.abc import Mapping
from contextlib import ExitStack
from pathlib import Path
from typing import Literal
from uuid import UUID

from pydantic import TypeAdapter, field_validator

from nexusflow.apps.local_bootstrap import TENANT_ID, USER_ID, LocalSettings, load_settings
from nexusflow.contracts.models import Contract, Identifier, Scope
from nexusflow.modules.durable_runtime.human_completions import SQLiteCompletionJournal
from nexusflow.modules.human_tasks.form_types import TaskFieldAccess
from nexusflow.modules.human_tasks.service import TaskService
from nexusflow.modules.identity_environments.repository import SQLiteIdentityRepository
from nexusflow.modules.identity_environments.types import Grant, GroupResolver
from nexusflow.modules.project_versioning.types import FormDefinition


class LocalTaskProfile(Contract):
    schema_version: Literal["0.1"] = "0.1"
    profile: Literal["local-demo-human-tasks"] = "local-demo-human-tasks"
    installation_id: str
    scope: Scope
    tasks_database: Literal["tasks.db"] = "tasks.db"
    completion_database: Literal["task-completions.db"] = "task-completions.db"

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
            raise ValueError("Local task profile supports only Dev")
        return value


def load_task_profile(directory: Path, settings: LocalSettings) -> LocalTaskProfile | None:
    """Validate existing state without opening writable databases or repairing it."""
    marker = directory / "human-tasks.json"
    files = (directory / "tasks.db", directory / "task-completions.db")
    if not marker.exists():
        if any(path.exists() for path in files):
            raise ValueError("Incomplete local task initialization; preserve existing state")
        return None
    with marker.open("rb") as stream:
        data = stream.read(16385)
    if len(data) > 16384:
        raise ValueError("Local task profile exceeds its size limit")
    profile = LocalTaskProfile.model_validate_json(data)
    expected = Scope(organization_id=settings.organization_id, environment_id="dev")
    if profile.installation_id != settings.installation_id or profile.scope != expected:
        raise ValueError("Local task profile does not match this installation")
    for path, tables in zip(
        files,
        (
            (
                "human_tasks",
                "human_commands",
                "human_events",
                "human_outbox",
                "human_task_forms",
                "human_task_notifications",
            ),
            ("temporal_task_completions",),
        ),
        strict=True,
    ):
        if not path.is_file():
            raise ValueError("Missing local task database; preserve existing state")
        connection = sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True)
        try:
            for table in tables:
                if (
                    connection.execute(
                        "SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (table,)
                    ).fetchone()
                    is None
                ):
                    raise ValueError("Incomplete local task database")
        finally:
            connection.close()
    return profile


def _dev_scope_map(
    primary: Scope,
    *,
    allowed_user_ids: frozenset[str] | None = None,
    additional_scopes: Mapping[Scope, frozenset[str]] | None = None,
) -> dict[Scope, frozenset[str]]:
    if primary.environment_id != "dev":
        raise ValueError("Local task assignments support only Dev")
    users = frozenset({USER_ID}) if allowed_user_ids is None else frozenset(allowed_user_ids)
    if not users or any(not user or len(user) > 128 for user in users):
        raise ValueError("Local task assignees require non-empty directory object IDs")
    scopes: dict[Scope, frozenset[str]] = {primary: users}
    if additional_scopes:
        for scope, principals in additional_scopes.items():
            if scope.environment_id != "dev":
                raise ValueError("Local task assignments support only Dev")
            allowed = frozenset(principals)
            if not allowed or any(not user or len(user) > 128 for user in allowed):
                raise ValueError("Local task assignees require non-empty directory object IDs")
            scopes[scope] = allowed
    return scopes


class LocalTaskAssignments:
    """Resolve trusted assignees for local-demo and optional Entra pilot OIDs.

    When a GroupResolver and allowlisted group IDs are configured for a scope,
    declared groups expand among that scope's allowed user OIDs via fresh
    directory membership. Without a resolver, groups still fail closed.
    """

    def __init__(
        self,
        scope: Scope,
        *,
        allowed_user_ids: frozenset[str] | None = None,
        additional_scopes: Mapping[Scope, frozenset[str]] | None = None,
        allowed_groups: Mapping[Scope, frozenset[str]] | None = None,
        scope_tenants: Mapping[Scope, str] | None = None,
        group_resolver: GroupResolver | None = None,
    ) -> None:
        self._allowed = _dev_scope_map(
            scope, allowed_user_ids=allowed_user_ids, additional_scopes=additional_scopes
        )
        groups: dict[Scope, frozenset[str]] = {}
        if allowed_groups:
            for group_scope, group_ids in allowed_groups.items():
                if group_scope.environment_id != "dev":
                    raise ValueError("Local task assignments support only Dev")
                allowed = frozenset(group_ids)
                if not allowed or any(not item or len(item) > 128 for item in allowed):
                    raise ValueError("Local task groups require non-empty directory object IDs")
                groups[group_scope] = allowed
        tenants: dict[Scope, str] = {}
        if scope_tenants:
            for tenant_scope, tenant_id in scope_tenants.items():
                if tenant_scope.environment_id != "dev" or not tenant_id or len(tenant_id) > 128:
                    raise ValueError("Local task group tenants must be Dev directory IDs")
                tenants[tenant_scope] = tenant_id
        self._allowed_groups = groups
        self._scope_tenants = tenants
        self._group_resolver = group_resolver
        self.scope = scope

    def resolve(
        self, scope: Scope, user_ids: tuple[str, ...], group_ids: tuple[str, ...]
    ) -> tuple[str, ...]:
        allowed = self._allowed.get(scope)
        if allowed is None:
            raise PermissionError("Unknown synthetic task assignment")
        if any(user not in allowed for user in user_ids):
            raise PermissionError("Unknown synthetic task assignment")
        resolved: list[str] = list(user_ids)
        if group_ids:
            allowlisted = self._allowed_groups.get(scope)
            tenant = self._scope_tenants.get(scope)
            resolver = self._group_resolver
            if (
                allowlisted is None
                or tenant is None
                or resolver is None
                or any(group not in allowlisted for group in group_ids)
            ):
                raise PermissionError("Unknown synthetic task assignment")
            wanted = frozenset(group_ids)
            for candidate in sorted(allowed):
                try:
                    membership = resolver.groups(tenant, candidate)
                except Exception as error:
                    raise PermissionError("Directory membership unavailable") from error
                if wanted & membership:
                    resolved.append(candidate)
        if not resolved:
            raise PermissionError("Unknown synthetic task assignment")
        # Preserve first-seen order while collapsing duplicates.
        return tuple(dict.fromkeys(resolved))


class LocalTaskFields:
    """Explicit field policy for local-demo and optional Entra pilot assignees."""

    def __init__(
        self,
        directory: Path,
        scope: Scope,
        *,
        allowed_user_ids: frozenset[str] | None = None,
        additional_scopes: Mapping[Scope, frozenset[str]] | None = None,
    ) -> None:
        self.database = (directory / "tasks.db").resolve()
        self._allowed = _dev_scope_map(
            scope, allowed_user_ids=allowed_user_ids, additional_scopes=additional_scopes
        )
        self.scope = scope

    def access(self, scope: Scope, task_id: str, actor_id: str) -> TaskFieldAccess:
        allowed = self._allowed.get(scope)
        if allowed is None or actor_id not in allowed:
            raise PermissionError("Local task field access denied")
        TypeAdapter(Identifier).validate_python(task_id, strict=True)
        connection = sqlite3.connect(self.database.as_uri() + "?mode=ro", uri=True)
        try:
            row = connection.execute(
                "SELECT definition FROM human_task_forms WHERE org=? AND env=? AND task=?",
                (scope.organization_id, scope.environment_id, task_id),
            ).fetchone()
        finally:
            connection.close()
        if row is None or len(row[0].encode("utf-8")) > 1048576:
            raise ValueError("Local task form is unavailable")
        definition = FormDefinition.model_validate_json(row[0])
        properties = definition.data_schema.get("properties")
        if not isinstance(properties, dict):
            raise ValueError("Local task form fields are unavailable")
        fields = frozenset(properties)
        # Shared form validation additionally enforces readOnly/writeOnly and
        # pinned form field_permissions; this policy grants no task access.
        return TaskFieldAccess(readable_fields=fields, editable_fields=fields)


class LocalTaskWorkerAuthorization:
    def __init__(
        self, scope: Scope, *, additional_scopes: tuple[Scope, ...] | frozenset[Scope] = ()
    ) -> None:
        scopes = frozenset({scope, *additional_scopes})
        if any(item.environment_id != "dev" for item in scopes):
            raise ValueError("Local task worker supports only Dev")
        self.scope = scope
        self.scopes = scopes

    def authorize(self, scope: Scope, permission: str, resource_id: str) -> str:
        if scope not in self.scopes or permission != "task.create":
            raise PermissionError("Local task worker access denied")
        TypeAdapter(Identifier).validate_python(resource_id, strict=True)
        return "local-task-worker"


def enable_tasks(directory: Path) -> LocalTaskProfile:
    """Caller must hold the installation lock. Never restore revoked identity state."""
    settings = load_settings(directory)
    existing = load_task_profile(directory, settings)
    if existing is not None:
        return existing
    scope = Scope(organization_id=settings.organization_id, environment_id="dev")
    profile = LocalTaskProfile(installation_id=settings.installation_id, scope=scope)
    with ExitStack() as stack:
        identity = SQLiteIdentityRepository(directory / "identity.db")
        stack.callback(identity.close)
        # The fixed grant ID and zero revision reject existing revoked tombstones.
        # No membership or author permissions are recreated by this operation.
        identity.save_grant(
            Grant("local-task-participant", scope, TENANT_ID, "user", USER_ID, "task_participant"),
            expected_revision=0,
        )
        # Optional Entra OID participants are applied on open_backend when the
        # pilot is configured; enable-tasks itself stays local-demo scoped.
        tasks = TaskService(
            directory / profile.tasks_database,
            LocalTaskWorkerAuthorization(scope),
            LocalTaskAssignments(scope),
        )
        stack.callback(tasks.close)
        journal = SQLiteCompletionJournal(directory / profile.completion_database)
        stack.callback(journal.close)
    with (directory / "human-tasks.json").open("x", encoding="utf-8") as stream:
        stream.write(profile.model_dump_json(indent=2))
    return profile
