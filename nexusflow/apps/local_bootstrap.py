"""Explicit synthetic local-demo bootstrap; never an Entra production provider."""

import json
import os
import sqlite3
import time
from collections.abc import Iterator
from contextlib import ExitStack, contextmanager
from pathlib import Path
from typing import Literal
from uuid import UUID, uuid4

import jwt
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from jsonschema import Draft202012Validator
from pydantic import field_validator

from nexusflow.apps.api_backend import (
    ApiBackend,
    RequestAuthorization,
    RuntimeGateway,
    TemporalRuntimeGateway,
)
from nexusflow.apps.entra_pilot import (
    ColocatedDevPlacementRepository,
    apply_entra_pilot_bootstrap,
    apply_entra_task_participant_grants,
    browser_auth_from_settings,
    compose_group_resolver,
    compose_signing_keys,
    disabled_browser_auth,
    entra_assignee_groups,
    entra_assignee_scopes,
    entra_scope_tenants,
    load_entra_pilot_settings,
)
from nexusflow.contracts.models import Contract, DataSchema, Identifier, Scope, check_data_schema
from nexusflow.modules.activity_catalog.catalog_repository import SQLiteCatalogRepository
from nexusflow.modules.activity_catalog.repository import SQLiteIntakeRepository
from nexusflow.modules.activity_catalog.types import ActivityManifest
from nexusflow.modules.durable_runtime.starts import AsyncStartDispatcher, SQLiteStartRepository
from nexusflow.modules.durable_runtime.types import Snapshot
from nexusflow.modules.identity_environments.repository import SQLiteIdentityRepository
from nexusflow.modules.identity_environments.service import AdmissionLimiter, IdentityService
from nexusflow.modules.identity_environments.types import (
    DirectoryBinding,
    Environment,
    Grant,
    IdentityRepository,
)
from nexusflow.modules.package_promotion.bindings import SQLiteBindingRepository
from nexusflow.modules.package_promotion.configuration_types import (
    ConfigurationMetadata,
    ConfigurationPage,
    ConfigurationRecord,
)
from nexusflow.modules.package_promotion.configurations import SQLiteConfigurationRepository
from nexusflow.modules.package_promotion.package_imports import SQLitePackageImportRepository
from nexusflow.modules.package_promotion.repository import SQLiteActivationRepository
from nexusflow.modules.package_promotion.transfers import SQLiteTransferRepository
from nexusflow.modules.package_promotion.types import ActivationRequest
from nexusflow.modules.project_versioning.repository import SQLiteProjectRepository

LOCAL_ADMISSION_PER_MINUTE = 6000
TENANT_ID = "11111111-1111-4111-8111-111111111111"
USER_ID = "22222222-2222-4222-8222-222222222222"
CLIENT_ID = "33333333-3333-4333-8333-333333333333"
AUDIENCE = "api://nexus-flow-local-demo"
FILES = (
    "private-key.pem",
    "public-jwks.json",
    "identity.db",
    "projects.db",
    "catalog.db",
    "intake.db",
    "activations.db",
    "starts.db",
)


class LocalSettings(Contract):
    schema_version: Literal["0.1"] = "0.1"
    profile: Literal["local-demo"] = "local-demo"
    organization_id: Identifier = "local-demo"
    configuration_revision: Identifier = "local-v1"
    installation_id: str

    @field_validator("installation_id")
    @classmethod
    def canonical_uuid(cls, value: str) -> str:
        if str(UUID(value)) != value:
            raise ValueError("Installation ID must be a canonical UUID")
        return value

    @field_validator("configuration_revision")
    @classmethod
    def immutable_configuration(cls, value: str) -> str:
        if value != "local-v1":
            raise ValueError("Unsupported local configuration revision")
        return value


class LocalCapabilities:
    """The bundled worker has no Python custom-activity execution provider."""

    def supports(self, scope: Scope, manifest: ActivityManifest) -> bool:
        return False


class LocalConfigurations:
    def __init__(
        self, settings: LocalSettings, *, extra_organization_ids: tuple[str, ...] = ()
    ) -> None:
        # Empty local-v1 configuration is valid for Dev/UAT/Prod on the installation
        # organization so package promote can materialize and activate without a
        # separate destination-configuration provider. Extra Entra pilot orgs stay Dev-only.
        scopes = [
            Scope(organization_id=settings.organization_id, environment_id=environment)
            for environment in ("dev", "uat", "prod")
        ]
        scopes.extend(
            Scope(organization_id=organization_id, environment_id="dev")
            for organization_id in extra_organization_ids
        )
        self.scopes = frozenset(scopes)
        # Preserve the historical single-scope attribute for existing callers/tests.
        self.scope = Scope(organization_id=settings.organization_id, environment_id="dev")

    def supports(self, scope: Scope, project_id: str, revision: str, schema: DataSchema) -> bool:
        if scope not in self.scopes or revision != "local-v1":
            return False
        try:
            check_data_schema(schema)

            # Local configuration is the immutable empty object. Never resolve references.
            def referenced(value: object) -> bool:
                if isinstance(value, dict):
                    return any(
                        k in {"$ref", "$dynamicRef"} or referenced(v) for k, v in value.items()
                    )
                return isinstance(value, list) and any(referenced(v) for v in value)

            return not referenced(schema) and Draft202012Validator(schema).is_valid({})
        except ValueError:
            return False


class LocalDemoConfigurations:
    """SQLite admin store plus local-v1 readiness fallback for package promote."""

    def __init__(
        self,
        settings: LocalSettings,
        database: Path,
        *,
        extra_organization_ids: tuple[str, ...] = (),
    ) -> None:
        self._store = SQLiteConfigurationRepository(database)
        self._local = LocalConfigurations(settings, extra_organization_ids=extra_organization_ids)
        # Preserve LocalConfigurations attributes used by existing callers/tests.
        self.scopes = self._local.scopes
        self.scope = self._local.scope

    def close(self) -> None:
        self._store.close()

    def put(
        self,
        scope: Scope,
        project_id: str,
        configuration_revision: str,
        values_json: str,
        actor_id: str,
    ) -> ConfigurationMetadata:
        return self._store.put(scope, project_id, configuration_revision, values_json, actor_id)

    def get(
        self, scope: Scope, project_id: str, configuration_revision: str
    ) -> ConfigurationRecord:
        return self._store.get(scope, project_id, configuration_revision)

    def list(
        self,
        scope: Scope,
        project_id: str,
        limit: int = 50,
        before_revision: int | None = None,
    ) -> ConfigurationPage:
        return self._store.list(scope, project_id, limit=limit, before_revision=before_revision)

    def supports(self, scope: Scope, project_id: str, revision: str, schema: DataSchema) -> bool:
        if self._local.supports(scope, project_id, revision, schema):
            return True
        return self._store.supports(scope, project_id, revision, schema)


class LocalSigningKeys:
    def __init__(self, jwks: dict[str, object]) -> None:
        self._jwks = jwks

    def jwks(self, directory_tenant_id: str) -> dict[str, object]:
        if directory_tenant_id != TENANT_ID:
            raise ValueError("Unknown synthetic directory")
        return self._jwks


def _binding(settings: LocalSettings) -> DirectoryBinding:
    return DirectoryBinding(
        settings.organization_id, TENANT_ID, AUDIENCE, allowed_user_clients=(CLIENT_ID,)
    )


def _public(private: rsa.RSAPrivateKey, settings: LocalSettings) -> dict[str, object]:
    return {
        "keys": [
            {
                **json.loads(jwt.algorithms.RSAAlgorithm.to_jwk(private.public_key())),
                "kid": settings.installation_id,
                "use": "sig",
                "alg": "RS256",
            }
        ]
    }


def _private(directory: Path) -> rsa.RSAPrivateKey:
    key = serialization.load_pem_private_key(_read_small(directory / "private-key.pem"), None)
    if not isinstance(key, rsa.RSAPrivateKey) or key.key_size != 2048:
        raise ValueError("Invalid local-demo signing key")
    return key


def _read_small(path: Path) -> bytes:
    with path.open("rb") as stream:
        data = stream.read(16385)
    if len(data) > 16384:
        raise ValueError("Local-demo metadata exceeds its size limit")
    return data


def load_settings(directory: Path) -> LocalSettings:
    try:
        settings = LocalSettings.model_validate_json(_read_small(directory / "settings.json"))
        if any(not (directory / name).is_file() for name in FILES):
            raise ValueError("Missing local-demo state")
        public = json.loads(_read_small(directory / "public-jwks.json"))
        if public != _public(_private(directory), settings):
            raise ValueError("Local-demo signing keys do not match")
        tables = {
            "identity.db": "bindings",
            "projects.db": "projects",
            "catalog.db": "activity_catalog",
            "intake.db": "activity_intake",
            "activations.db": "active_projects",
            "starts.db": "runtime_starts",
        }
        for filename, table in tables.items():
            connection = sqlite3.connect(
                (directory / filename).resolve().as_uri() + "?mode=ro", uri=True
            )
            try:
                if (
                    connection.execute(
                        "SELECT name FROM sqlite_master WHERE type='table' AND name=?", (table,)
                    ).fetchone()
                    is None
                ):
                    raise ValueError("Incomplete local-demo database")
            finally:
                connection.close()
        # Do not recreate missing identity state or restore revoked grants.
        with ExitStack() as stack:
            repository = SQLiteIdentityRepository(directory / "identity.db")
            stack.callback(repository.close)
            if repository.binding(settings.organization_id) != _binding(settings):
                raise ValueError("Local-demo directory binding does not match settings")
        return settings
    except (OSError, ValueError, sqlite3.Error) as error:
        raise ValueError("Invalid or incomplete local-demo initialization") from error


def issue_token(directory: Path, lifetime_seconds: int = 3600) -> str:
    if type(lifetime_seconds) is not int or not 1 <= lifetime_seconds <= 86400:
        raise ValueError("Local token lifetime must be between 1 and 86400 seconds")
    settings = load_settings(directory)
    return _token(directory, settings, lifetime_seconds)


def _token(directory: Path, settings: LocalSettings, lifetime: int) -> str:
    now = int(time.time())
    return jwt.encode(
        {
            "tid": TENANT_ID,
            "oid": USER_ID,
            "sub": USER_ID,
            "ver": "2.0",
            "aud": AUDIENCE,
            "iss": f"https://login.microsoftonline.com/{TENANT_ID}/v2.0",
            "azp": CLIENT_ID,
            "scp": "access_as_user",
            "iat": now,
            "nbf": now,
            "exp": now + lifetime,
            "groups": [],
        },
        _private(directory),
        algorithm="RS256",
        headers={"kid": settings.installation_id},
    )


@contextmanager
def _backend(
    directory: Path,
    settings: LocalSettings,
    runtime: RuntimeGateway,
    *,
    tasks_enabled: bool = False,
    debug_enabled: bool = False,
    mock_fixtures_enabled: bool = False,
    schedules_enabled: bool = False,
    webhooks_enabled: bool = False,
    form_starts_enabled: bool = False,
    graph_enabled: bool = False,
) -> Iterator[ApiBackend]:
    from nexusflow.apps.local_debug import load_debug_profile
    from nexusflow.apps.local_form_starts import load_form_start_profile
    from nexusflow.apps.local_graph import GRAPH_CAPABILITIES, load_graph_profile
    from nexusflow.apps.local_mocks import load_mock_fixture_profile
    from nexusflow.apps.local_schedules import load_schedule_profile
    from nexusflow.apps.local_tasks import LocalTaskAssignments, LocalTaskFields, load_task_profile
    from nexusflow.apps.local_webhooks import load_webhook_profile
    from nexusflow.modules.connectors.email_connection_repository import (
        SQLiteEmailConnectionRepository,
    )
    from nexusflow.modules.connectors.mock_repository import SQLiteHTTPMockScenarios
    from nexusflow.modules.connectors.repository import SQLiteConnectionRepository
    from nexusflow.modules.connectors.sql_connection_repository import (
        SQLiteSQLConnectionRepository,
    )
    from nexusflow.modules.connectors.sql_execute_mock_store import MemorySQLExecuteMockStore
    from nexusflow.modules.connectors.sql_mock_store import MemorySQLMockStore
    from nexusflow.modules.designer_debugger.repository import SQLiteDebugSessionRepository
    from nexusflow.modules.designer_debugger.temporal import TemporalDebugRuntime
    from nexusflow.modules.durable_runtime.form_starts import SQLiteFormStartRepository
    from nexusflow.modules.durable_runtime.graph_starts import SQLiteGraphStartRepository
    from nexusflow.modules.durable_runtime.schedules import SQLiteScheduleRepository
    from nexusflow.modules.durable_runtime.webhooks import SQLiteWebhookRepository

    profile = load_task_profile(directory, settings) if tasks_enabled else None
    debug_profile = load_debug_profile(directory, settings) if debug_enabled else None
    mock_profile = load_mock_fixture_profile(directory, settings) if mock_fixtures_enabled else None
    schedule_profile = load_schedule_profile(directory, settings) if schedules_enabled else None
    webhook_profile = load_webhook_profile(directory, settings) if webhooks_enabled else None
    graph_profile = load_graph_profile(directory, settings) if graph_enabled else None
    form_start_profile = (
        load_form_start_profile(directory, settings) if form_starts_enabled else None
    )
    if debug_profile is not None and not isinstance(runtime, TemporalRuntimeGateway):
        raise ValueError("Local debugger requires the owned Temporal runtime")
    with ExitStack() as stack:
        identity = SQLiteIdentityRepository(directory / "identity.db")
        stack.callback(identity.close)
        projects = SQLiteProjectRepository(directory / "projects.db")
        stack.callback(projects.close)
        catalog = SQLiteCatalogRepository(directory / "catalog.db")
        stack.callback(catalog.close)
        intake = SQLiteIntakeRepository(directory / "intake.db")
        stack.callback(intake.close)
        activations = SQLiteActivationRepository(directory / "activations.db")
        stack.callback(activations.close)
        starts = SQLiteStartRepository(directory / "starts.db")
        stack.callback(starts.close)
        connections = SQLiteConnectionRepository(directory / "connections.db")
        stack.callback(connections.close)
        email_connections = SQLiteEmailConnectionRepository(directory / "email-connections.db")
        stack.callback(email_connections.close)
        sql_connections = SQLiteSQLConnectionRepository(directory / "sql-connections.db")
        stack.callback(sql_connections.close)
        sql_mock_fixtures = MemorySQLMockStore()
        sql_execute_mock_fixtures = MemorySQLExecuteMockStore()
        schedules = None
        if schedule_profile is not None:
            schedules = SQLiteScheduleRepository(directory / schedule_profile.schedules_database)
            stack.callback(schedules.close)
        webhooks = None
        if webhook_profile is not None:
            webhooks = SQLiteWebhookRepository(directory / webhook_profile.webhooks_database)
            stack.callback(webhooks.close)
        form_starts = None
        if form_start_profile is not None:
            form_starts = SQLiteFormStartRepository(
                directory / form_start_profile.form_starts_database
            )
            stack.callback(form_starts.close)
        graph_starts = None
        if graph_profile is not None:
            if not isinstance(runtime, TemporalRuntimeGateway):
                raise ValueError("The local graph runtime requires the owned Temporal runtime")
            graph_starts = SQLiteGraphStartRepository(directory / graph_profile.starts_database)
            stack.callback(graph_starts.close)
        debug_sessions = None
        debug_runtime = None
        if debug_profile is not None:
            assert isinstance(runtime, TemporalRuntimeGateway)
            debug_sessions = SQLiteDebugSessionRepository(
                directory / debug_profile.sessions_database
            )
            stack.callback(debug_sessions.close)
            debug_runtime = TemporalDebugRuntime(runtime.clients, runtime.journal)
        package_imports = SQLitePackageImportRepository(directory / "package-imports.db")
        stack.callback(package_imports.close)
        package_transfers = SQLiteTransferRepository(directory / "package-transfers.db")
        stack.callback(package_transfers.close)
        mock_fixtures = None
        if mock_profile is not None:
            mock_fixtures = SQLiteHTTPMockScenarios(directory / mock_profile.fixtures_database)
            stack.callback(mock_fixtures.close)
        entra = load_entra_pilot_settings()
        browser_auth = disabled_browser_auth()
        local_keys = LocalSigningKeys(_public(_private(directory), settings))
        groups = None
        extra_orgs: tuple[str, ...] = ()
        entra_assignees: dict[Scope, frozenset[str]] = {}
        entra_groups: dict[Scope, frozenset[str]] = {}
        entra_tenants: dict[Scope, str] = {}
        identity_port: IdentityRepository = identity
        if entra is not None:
            apply_entra_pilot_bootstrap(identity, entra)
            browser_auth = browser_auth_from_settings(entra)
            groups = compose_group_resolver(local_tenant_id=TENANT_ID, entra=entra)
            if entra.organization_id != settings.organization_id:
                extra_orgs = (entra.organization_id,)
                local_dev = next(
                    item
                    for item in identity.environments(settings.organization_id)
                    if item.scope.environment_id == "dev"
                )
                # Hosted Dev dual-placement: API placement for Entra Dev shares the
                # local-demo Temporal namespace/queue without rewriting unique DB rows.
                identity_port = ColocatedDevPlacementRepository(
                    identity,
                    organization_id=entra.organization_id,
                    namespace=local_dev.temporal_namespace,
                    queue=local_dev.task_queue,
                )
            if profile is not None:
                # Hosted Dev only: allow configured Entra author OIDs as assignees.
                # Group expansion requires the Graph resolver.
                apply_entra_task_participant_grants(identity, entra)
                entra_assignees = entra_assignee_scopes(entra)
                if groups is not None:
                    entra_groups = entra_assignee_groups(entra)
                    entra_tenants = entra_scope_tenants(entra)
        configurations = LocalDemoConfigurations(
            settings,
            directory / "configurations.db",
            extra_organization_ids=extra_orgs,
        )
        stack.callback(configurations.close)
        bindings = SQLiteBindingRepository(directory / "bindings.db")
        stack.callback(bindings.close)
        keys = compose_signing_keys(local_tenant_id=TENANT_ID, local_keys=local_keys, entra=entra)
        task_assignments = None
        task_fields = None
        if profile is not None:
            task_assignments = LocalTaskAssignments(
                profile.scope,
                additional_scopes=entra_assignees or None,
                allowed_groups=entra_groups or None,
                scope_tenants=entra_tenants or None,
                group_resolver=groups,
            )
            task_fields = LocalTaskFields(
                directory, profile.scope, additional_scopes=entra_assignees or None
            )
        yield ApiBackend(
            IdentityService(
                identity_port,
                keys,
                groups=groups,
                limiter=AdmissionLimiter(maximum=LOCAL_ADMISSION_PER_MINUTE),
            ),
            projects,
            catalog,
            intake,
            activations,
            starts,
            LocalCapabilities(),
            configurations,
            runtime,
            tasks_database=directory / profile.tasks_database if profile else None,
            task_assignments=task_assignments,
            task_fields=task_fields,
            bindings=bindings,
            package_imports=package_imports,
            package_transfers=package_transfers,
            debug_sessions=debug_sessions,
            debug_runtime=debug_runtime,
            connections=connections,
            email_connections=email_connections,
            sql_connections=sql_connections,
            sql_mock_fixtures=sql_mock_fixtures,
            sql_execute_mock_fixtures=sql_execute_mock_fixtures,
            mock_fixtures=mock_fixtures,
            mock_fixture_dev_scopes=(mock_profile.scope,) if mock_profile else (),
            browser_auth=browser_auth,
            schedules=schedules,
            webhooks=webhooks,
            form_starts=form_starts,
            graph_starts=graph_starts,
            graph_capabilities=GRAPH_CAPABILITIES if graph_profile is not None else frozenset(),
        )


@contextmanager
def open_backend(directory: Path, runtime: RuntimeGateway) -> Iterator[ApiBackend]:
    settings = load_settings(directory)
    with _backend(
        directory,
        settings,
        runtime,
        tasks_enabled=True,
        debug_enabled=True,
        mock_fixtures_enabled=True,
        schedules_enabled=True,
        webhooks_enabled=True,
        form_starts_enabled=True,
        graph_enabled=True,
    ) as backend:
        yield backend


def _welcome() -> str:
    nodes = [
        {
            "node_id": name,
            "kind": name,
            "named_ports": {
                "inputs": [] if name == "start" else ["in"],
                "outputs": [] if name == "end" else ["out"],
            },
            "input_mapping": {"seconds": 1} if name == "wait" else {},
        }
        for name in ("start", "wait", "end")
    ]
    return json.dumps(
        {
            "schema_version": "0.1",
            "workflows": [
                {
                    "schema_version": "0.1",
                    "workflow_id": "welcome",
                    "input_schema": {"type": "object"},
                    "output_schema": {"type": "object"},
                    "nodes": nodes,
                    "start_definitions": [
                        {"start_id": "manual", "node_id": "start", "kind": "manual"}
                    ],
                    "edges": [
                        {
                            "source_node_id": a,
                            "source_port": "out",
                            "target_node_id": b,
                            "target_port": "in",
                        }
                        for a, b in (("start", "wait"), ("wait", "end"))
                    ],
                    "error_routes": [],
                }
            ],
        }
    )


class _InitializationRuntime:
    async def dispatcher(self, placement: Environment) -> AsyncStartDispatcher:
        raise RuntimeError("Initialization cannot dispatch workflows")

    async def snapshot(self, placement: Environment, execution_id: str) -> Snapshot:
        raise RuntimeError("Initialization cannot query workflows")


def initialize(directory: Path) -> LocalSettings:
    """Create a new explicit demo; the caller serializes initialization with its lock."""
    if (directory / "settings.json").exists():
        return load_settings(directory)
    directory.mkdir(parents=True, exist_ok=True)
    # The launcher may hold its exclusive initialization lock in this directory.
    if any(path.name != ".launcher.lock" for path in directory.iterdir()):
        raise ValueError("Directory is populated or initialization is incomplete")
    settings = LocalSettings(installation_id=str(uuid4()))
    private = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    descriptor = os.open(directory / "private-key.pem", os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(descriptor, "wb") as stream:
        stream.write(
            private.private_bytes(
                serialization.Encoding.PEM,
                serialization.PrivateFormat.PKCS8,
                serialization.NoEncryption(),
            )
        )
    (directory / "private-key.pem").chmod(0o600)
    with (directory / "public-jwks.json").open("x", encoding="utf-8") as stream:
        json.dump(_public(private, settings), stream)
    identity = SQLiteIdentityRepository(directory / "identity.db")
    try:
        identity.register_binding(_binding(settings))
        identity.add_membership(settings.organization_id, TENANT_ID, "user", USER_ID)
        identity.provision_environments(settings.organization_id)
        identity.save_grant(
            Grant(
                "local-author",
                Scope(organization_id=settings.organization_id, environment_id="dev"),
                TENANT_ID,
                "user",
                USER_ID,
                "business_author",
            ),
            expected_revision=0,
        )
    finally:
        identity.close()
    # No runtime operations are used when publishing/activating the seed.

    with _backend(directory, settings, _InitializationRuntime()) as backend:
        authorization = RequestAuthorization(
            backend.identity, _token(directory, settings, 300), "bootstrap"
        )
        scope = Scope(organization_id=settings.organization_id, environment_id="dev")
        service = backend.project_service(authorization, scope)
        revision = service.create(scope, "welcome", "Welcome to Nexus Flow Designer", _welcome())
        release = service.publish(scope, "welcome", revision.number, "welcome-release")
        backend.activation_service(authorization).apply(
            scope,
            ActivationRequest(
                project_id="welcome",
                release_id=release.release_id,
                configuration_revision=settings.configuration_revision,
                operation_id="welcome-activation",
                expected_revision=0,
            ),
        )
    with (directory / "settings.json").open("x", encoding="utf-8") as stream:
        stream.write(settings.model_dump_json(indent=2))
    return settings
