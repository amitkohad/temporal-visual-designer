"""Explicit application composition; required providers have no fake defaults."""

import json
from collections.abc import Awaitable, Callable, Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import timedelta
from pathlib import Path
from typing import Protocol, runtime_checkable

from pydantic import TypeAdapter
from temporalio.client import Client

from nexusflow.apps.catalog_adapters import ScopedCatalog
from nexusflow.apps.entra_pilot import BrowserAuthPublicConfig, disabled_browser_auth
from nexusflow.apps.graph_readiness import RoutedActivationReadiness
from nexusflow.contracts.graph import ExecutionProgress, GraphPlan
from nexusflow.contracts.models import ActivityDescriptor, Identifier, Scope
from nexusflow.modules.activity_catalog.catalog import CatalogService
from nexusflow.modules.activity_catalog.catalog_types import (
    CatalogEntry,
    CatalogRepository,
    RuntimeCapabilities,
)
from nexusflow.modules.activity_catalog.service import IntakeService
from nexusflow.modules.activity_catalog.types import IntakeRepository
from nexusflow.modules.connectors.builtin_catalog import BuiltinActivityCatalog
from nexusflow.modules.connectors.email_connection_service import EmailConnectionService
from nexusflow.modules.connectors.email_connection_types import EmailConnectionRepository
from nexusflow.modules.connectors.mock_admin import HTTPMockFixtureService
from nexusflow.modules.connectors.mock_admin_types import (
    HTTPMockFixtureAdminError,
    HTTPMockFixtureStore,
)
from nexusflow.modules.connectors.service import ConnectionService
from nexusflow.modules.connectors.sql_connection_service import SQLConnectionService
from nexusflow.modules.connectors.sql_connection_types import SQLConnectionRepository
from nexusflow.modules.connectors.sql_execute_mock_admin import SQLExecuteMockFixtureAdmin
from nexusflow.modules.connectors.sql_execute_mock_admin_types import (
    SQLExecuteMockFixtureAdminError,
    SQLExecuteMockFixtureStore,
)
from nexusflow.modules.connectors.sql_mock_admin import SQLMockFixtureAdmin
from nexusflow.modules.connectors.sql_mock_admin_types import (
    SQLMockFixtureAdminError,
    SQLMockFixtureStore,
)
from nexusflow.modules.connectors.types import ConnectionError, ConnectionRepository
from nexusflow.modules.designer_debugger.repository import SQLiteDebugSessionRepository
from nexusflow.modules.designer_debugger.service import DebugSessionService
from nexusflow.modules.designer_debugger.types import DebugError, DebugRuntime
from nexusflow.modules.designer_forms.validation import AuthoringValidator
from nexusflow.modules.durable_runtime.form_start_types import FormStartError
from nexusflow.modules.durable_runtime.form_starts import (
    AsyncFormStartService,
    FormStartAdmin,
    SQLiteFormStartRepository,
)
from nexusflow.modules.durable_runtime.form_starts import UtcClock as FormStartUtcClock
from nexusflow.modules.durable_runtime.graph_progress_reader import GraphProgressReader
from nexusflow.modules.durable_runtime.graph_starts import (
    AsyncGraphStartDispatcher,
    AsyncRoutedStartService,
    GraphStartDispatcher,
    GraphStartReceipt,
    SQLiteGraphStartRepository,
)
from nexusflow.modules.durable_runtime.schedule_types import ScheduleAuthorization, ScheduleError
from nexusflow.modules.durable_runtime.schedules import (
    AsyncScheduleService,
    ScheduleAdmin,
    SQLiteScheduleRepository,
    UtcClock,
)
from nexusflow.modules.durable_runtime.starts import (
    AsyncStartDispatcher,
    AsyncStartService,
    SQLiteStartRepository,
    StartAuthorization,
    StartError,
    StartReceipt,
)
from nexusflow.modules.durable_runtime.temporal_starts import (
    SQLiteDispatchJournal,
    TemporalStartDispatcher,
)
from nexusflow.modules.durable_runtime.types import ExecutionPlan, Snapshot
from nexusflow.modules.durable_runtime.webhook_types import WebhookError
from nexusflow.modules.durable_runtime.webhooks import (
    AsyncWebhookService,
    SQLiteWebhookRepository,
    WebhookAdmin,
)
from nexusflow.modules.durable_runtime.webhooks import UtcClock as WebhookUtcClock
from nexusflow.modules.durable_runtime.workflow import ProofWorkflow
from nexusflow.modules.human_tasks.form_types import TaskFieldPolicy
from nexusflow.modules.human_tasks.forms import TaskFormService
from nexusflow.modules.human_tasks.service import TaskService
from nexusflow.modules.human_tasks.types import AssignmentResolver, TaskAuthorization, TaskError
from nexusflow.modules.identity_environments.service import IdentityService
from nexusflow.modules.identity_environments.types import Environment
from nexusflow.modules.package_promotion.attachments import DeploymentAttachmentService
from nexusflow.modules.package_promotion.binding_types import BindingRepositoryPort
from nexusflow.modules.package_promotion.bindings import BindingService
from nexusflow.modules.package_promotion.configuration_types import ConfigurationRepository
from nexusflow.modules.package_promotion.configurations import ConfigurationService
from nexusflow.modules.package_promotion.materialization_types import MaterializationRepository
from nexusflow.modules.package_promotion.materializations import PackageMaterializationService
from nexusflow.modules.package_promotion.package_imports import (
    PackageImportRepository,
    PackageImportService,
)
from nexusflow.modules.package_promotion.packages import ProjectPackageService
from nexusflow.modules.package_promotion.readiness import ProofActivationReadiness
from nexusflow.modules.package_promotion.repository import SQLiteActivationRepository
from nexusflow.modules.package_promotion.service import ActivatedReleaseResolver, ActivationService
from nexusflow.modules.package_promotion.transfers import (
    SecurePackageTransferService,
    TransferReceiptRepository,
)
from nexusflow.modules.package_promotion.types import ActivationError, ConfigurationCompatibility
from nexusflow.modules.project_versioning.service import ProjectService
from nexusflow.modules.project_versioning.types import ProjectRepository


class RuntimeGateway(Protocol):
    async def dispatcher(self, placement: Environment) -> AsyncStartDispatcher: ...
    async def snapshot(self, placement: Environment, execution_id: str) -> Snapshot: ...


@runtime_checkable
class GraphRuntimeGateway(RuntimeGateway, Protocol):
    async def graph_dispatcher(self, placement: Environment) -> AsyncGraphStartDispatcher: ...
    async def graph_progress(
        self, placement: Environment, plan: GraphPlan, execution_id: str, dispatched: bool
    ) -> ExecutionProgress: ...


BUILTIN_PUBLISHER = "nexus-flow-builtin"
BUILTIN_TIMESTAMP = "2026-01-01T00:00:00Z"


def builtin_entry(scope: Scope, descriptor: ActivityDescriptor) -> CatalogEntry:
    """Catalog-shaped, metadata-only listing of a built-in activity (no bundle, no publish)."""
    manifest = {
        "schema_version": "0.1",
        "builtin": True,
        "descriptor": descriptor.model_dump(mode="json"),
    }
    return CatalogEntry(
        scope,
        descriptor.activity_ref,
        json.dumps(manifest, sort_keys=True, separators=(",", ":"), allow_nan=False),
        "published",
        1,
        BUILTIN_PUBLISHER,
        BUILTIN_TIMESTAMP,
        BUILTIN_PUBLISHER,
        BUILTIN_TIMESTAMP,
    )


class PlacedStartDispatcher:
    """Resolve the remote client only when an intent still needs dispatch."""

    def __init__(self, gateway: RuntimeGateway, placement: Environment) -> None:
        self.gateway = gateway
        self.placement = placement

    async def start(self, execution_id: str, plan: ExecutionPlan) -> None:
        dispatcher = await self.gateway.dispatcher(self.placement)
        await dispatcher.start(execution_id, plan)


class PlacedGraphStartDispatcher:
    """Graph counterpart of `PlacedStartDispatcher` with the same lazy client resolution."""

    def __init__(self, gateway: GraphRuntimeGateway, placement: Environment) -> None:
        self.gateway = gateway
        self.placement = placement

    async def start(self, execution_id: str, plan: GraphPlan) -> None:
        dispatcher = await self.gateway.graph_dispatcher(self.placement)
        await dispatcher.start(execution_id, plan)


class TemporalRuntimeGateway:
    def __init__(
        self,
        clients: Callable[[Environment], Awaitable[Client]],
        journal: SQLiteDispatchJournal,
    ) -> None:
        self.clients = clients
        self.journal = journal

    async def _client(self, placement: Environment) -> Client:
        client = await self.clients(placement)
        if client.namespace != placement.temporal_namespace:
            raise OSError("Runtime namespace does not match placement")
        return client

    async def dispatcher(self, placement: Environment) -> AsyncStartDispatcher:
        return TemporalStartDispatcher(
            await self._client(placement), self.journal, placement.scope, placement.task_queue
        )

    async def graph_dispatcher(self, placement: Environment) -> AsyncGraphStartDispatcher:
        return GraphStartDispatcher(
            await self._client(placement), self.journal, placement.scope, placement.task_queue
        )

    async def graph_progress(
        self, placement: Environment, plan: GraphPlan, execution_id: str, dispatched: bool
    ) -> ExecutionProgress:
        client = await self._client(placement)
        return await GraphProgressReader(client).read(
            plan, execution_id, self.journal.run_id(execution_id), dispatched=dispatched
        )

    async def snapshot(self, placement: Environment, execution_id: str) -> Snapshot:
        client = await self._client(placement)
        return await client.get_workflow_handle(execution_id).query(
            ProofWorkflow.snapshot, rpc_timeout=timedelta(seconds=10)
        )


class RequestAuthorization:
    def __init__(self, identity: IdentityService, token: str, request_id: str) -> None:
        self.identity = identity
        self.token = token
        self.request_id = request_id

    def authorize(self, scope: Scope, permission: str, project_id: str = "") -> str:
        context = self.identity.authorize(
            self.token,
            scope,
            permission,
            request_id=self.request_id,
            correlation_id=self.request_id,
        )
        return context.actor.subject


class RequestTaskAuthorization:
    """Authorize the same verified principal whose immutable oid owns the task."""

    def __init__(self, authorization: RequestAuthorization) -> None:
        self.authorization = authorization

    def authorize(self, scope: Scope, permission: str, resource_id: str) -> str:
        request = self.authorization
        return request.identity.authorize_user_object_id(
            request.token,
            scope,
            permission,
            request_id=request.request_id,
            correlation_id=request.request_id,
        )


class _ScheduleStartAuth:
    def __init__(self, authorization: RequestAuthorization) -> None:
        self.authorization = authorization

    def authorize(self, scope: Scope, project_id: str) -> None:
        self.authorization.authorize(scope, "run.start", project_id)


class _WebhookIngressStartAuth:
    """Host-side start auth used after webhook secret + replay checks succeed."""

    def __init__(self, scope: Scope) -> None:
        self.scope = scope

    def authorize(self, scope: Scope, project_id: str) -> None:
        if scope != self.scope:
            raise PermissionError("Webhook deliver scope mismatch")
        TypeAdapter(Identifier).validate_python(project_id)


@dataclass(frozen=True)
class ApiBackend:
    identity: IdentityService
    projects: ProjectRepository
    catalog: CatalogRepository
    intake: IntakeRepository
    activations: SQLiteActivationRepository
    starts: SQLiteStartRepository
    capabilities: RuntimeCapabilities
    configurations: ConfigurationCompatibility
    runtime: RuntimeGateway
    tasks_database: Path | None = None
    task_assignments: AssignmentResolver | None = None
    task_fields: TaskFieldPolicy | None = None
    bindings: BindingRepositoryPort | None = None
    package_imports: PackageImportRepository | None = None
    package_transfers: TransferReceiptRepository | None = None
    debug_sessions: SQLiteDebugSessionRepository | None = None
    debug_runtime: DebugRuntime | None = None
    connections: ConnectionRepository | None = None
    mock_fixtures: HTTPMockFixtureStore | None = None
    mock_fixture_dev_scopes: tuple[Scope, ...] = ()
    email_connections: EmailConnectionRepository | None = None
    sql_connections: SQLConnectionRepository | None = None
    sql_mock_fixtures: SQLMockFixtureStore | None = None
    sql_execute_mock_fixtures: SQLExecuteMockFixtureStore | None = None
    browser_auth: BrowserAuthPublicConfig | None = None
    schedules: SQLiteScheduleRepository | None = None
    webhooks: SQLiteWebhookRepository | None = None
    form_starts: SQLiteFormStartRepository | None = None
    graph_starts: SQLiteGraphStartRepository | None = None
    graph_capabilities: frozenset[str] = frozenset()

    def public_browser_auth(self) -> BrowserAuthPublicConfig:
        return self.browser_auth if self.browser_auth is not None else disabled_browser_auth()

    def schedule_admin(self, authorization: RequestAuthorization, scope: Scope) -> ScheduleAdmin:
        if self.schedules is None:
            raise ScheduleError("unavailable", "Schedule provider is not configured")
        return ScheduleAdmin(
            self.schedules, _ScheduleStartAuth(authorization), self.starts, UtcClock()
        )

    def webhook_admin(self, authorization: RequestAuthorization, scope: Scope) -> WebhookAdmin:
        if self.webhooks is None:
            raise WebhookError("unavailable", "Webhook provider is not configured")
        return WebhookAdmin(
            self.webhooks, _ScheduleStartAuth(authorization), self.starts, WebhookUtcClock()
        )

    def webhook_delivery(self, scope: Scope, placement: Environment) -> AsyncWebhookService:
        if self.webhooks is None:
            raise WebhookError("unavailable", "Webhook provider is not configured")
        auth = _WebhookIngressStartAuth(scope)
        return AsyncWebhookService(
            self.webhooks,
            auth,
            self.start_service(auth, placement),
            self.starts,
            WebhookUtcClock(),
            graph_starts=self.graph_starts,
        )

    def webhook_placement(self, scope: Scope) -> Environment:
        """Resolve Dev placement for secret-authenticated ingress (no session token)."""
        if self.webhooks is None:
            raise WebhookError("unavailable", "Webhook provider is not configured")
        matches = [
            item
            for item in self.identity.repository.environments(scope.organization_id)
            if item.scope == scope
        ]
        if len(matches) != 1:
            raise WebhookError("unavailable", "Webhook runtime placement is unavailable")
        return matches[0]

    def form_start_admin(self, authorization: RequestAuthorization, scope: Scope) -> FormStartAdmin:
        if self.form_starts is None:
            raise FormStartError("unavailable", "Form start provider is not configured")
        return FormStartAdmin(
            self.form_starts, _ScheduleStartAuth(authorization), self.starts, FormStartUtcClock()
        )

    def form_start_submit(
        self, authorization: RequestAuthorization, scope: Scope, placement: Environment
    ) -> AsyncFormStartService:
        if self.form_starts is None:
            raise FormStartError("unavailable", "Form start provider is not configured")
        auth = _ScheduleStartAuth(authorization)
        return AsyncFormStartService(
            self.form_starts,
            auth,
            self.start_service(auth, placement),
            self.starts,
            FormStartUtcClock(),
            graph_starts=self.graph_starts,
        )

    def schedule_fire(
        self, authorization: ScheduleAuthorization, placement: Environment
    ) -> AsyncScheduleService:
        """Local poller fire path; routes by active release `runtime_version` when graph is on."""
        if self.schedules is None:
            raise ScheduleError("unavailable", "Schedule provider is not configured")
        return AsyncScheduleService(
            self.schedules,
            authorization,
            self.start_service(authorization, placement),
            self.starts,
            UtcClock(),
            graph_starts=self.graph_starts,
        )

    def email_connection_service(
        self, authorization: RequestAuthorization, scope: Scope
    ) -> EmailConnectionService:
        authorization.authorize(scope, "connection.manage", "connections")
        if not isinstance(self.email_connections, EmailConnectionRepository):
            raise ConnectionError("unavailable", "Email connection provider is not configured")
        return EmailConnectionService(self.email_connections, authorization)

    def sql_connection_service(
        self, authorization: RequestAuthorization, scope: Scope
    ) -> SQLConnectionService:
        authorization.authorize(scope, "connection.manage", "connections")
        if not isinstance(self.sql_connections, SQLConnectionRepository):
            raise ConnectionError("unavailable", "SQL connection provider is not configured")
        return SQLConnectionService(self.sql_connections, authorization)

    def sql_mock_fixture_admin(
        self, authorization: RequestAuthorization, scope: Scope
    ) -> SQLMockFixtureAdmin:
        authorization.authorize(scope, "connection.manage", "connections")
        if scope.environment_id != "dev":
            raise SQLMockFixtureAdminError("forbidden") from None
        if self.sql_mock_fixtures is None:
            raise SQLMockFixtureAdminError("unavailable")
        return SQLMockFixtureAdmin(self.sql_mock_fixtures, authorization)

    def sql_execute_mock_fixture_admin(
        self, authorization: RequestAuthorization, scope: Scope
    ) -> SQLExecuteMockFixtureAdmin:
        authorization.authorize(scope, "connection.manage", "connections")
        if scope.environment_id != "dev":
            raise SQLExecuteMockFixtureAdminError("forbidden") from None
        if self.sql_execute_mock_fixtures is None:
            raise SQLExecuteMockFixtureAdminError("unavailable")
        return SQLExecuteMockFixtureAdmin(self.sql_execute_mock_fixtures, authorization)

    def mock_fixture_service(
        self, authorization: RequestAuthorization, scope: Scope
    ) -> HTTPMockFixtureService:
        authorization.authorize(scope, "connection.manage", "connections")
        if scope.environment_id != "dev":
            raise HTTPMockFixtureAdminError("forbidden") from None
        try:
            if type(self.mock_fixture_dev_scopes) is not tuple:
                raise ValueError
            configured = []
            for item in self.mock_fixture_dev_scopes:
                if type(item) is not Scope:
                    raise ValueError
                configured.append(
                    Scope.model_validate(
                        {
                            "organization_id": item.organization_id,
                            "environment_id": item.environment_id,
                        },
                        strict=True,
                    )
                )
            keys = [(item.organization_id, item.environment_id) for item in configured]
            if len(set(keys)) != len(keys) or any(
                item.environment_id != "dev" for item in configured
            ):
                raise ValueError
        except Exception:
            raise HTTPMockFixtureAdminError("unavailable") from None
        if scope not in configured:
            raise HTTPMockFixtureAdminError("forbidden") from None
        if self.mock_fixtures is None:
            raise HTTPMockFixtureAdminError("unavailable") from None
        try:
            return HTTPMockFixtureService(self.mock_fixtures, authorization, tuple(configured))
        except ValueError:
            raise HTTPMockFixtureAdminError("unavailable") from None

    def connection_service(
        self, authorization: RequestAuthorization, scope: Scope
    ) -> ConnectionService:
        authorization.authorize(scope, "connection.manage", "connections")
        if not isinstance(self.connections, ConnectionRepository):
            raise ConnectionError("unavailable", "Connection provider is not configured")
        return ConnectionService(self.connections, authorization)

    def debug_service(
        self, authorization: RequestAuthorization, scope: Scope
    ) -> DebugSessionService:
        authorization.authorize(scope, "debug.execute")
        if scope.environment_id != "dev":
            raise DebugError("forbidden", "Debugging requires Dev")
        if self.debug_sessions is None or self.debug_runtime is None:
            raise DebugError("unavailable", "Debug provider is not configured")
        placement = self.identity.placement(
            authorization.token,
            scope,
            request_id=authorization.request_id,
            correlation_id=authorization.request_id,
        )
        return DebugSessionService(
            self.debug_sessions,
            self.projects,
            authorization,
            self.debug_runtime,
            placement,
            self.activation_readiness(),
            self.catalog,
        )

    def configuration_service(
        self, authorization: RequestAuthorization, scope: Scope
    ) -> ConfigurationService:
        authorization.authorize(scope, "connection.manage", "configurations")
        if not isinstance(self.configurations, ConfigurationRepository):
            raise ActivationError("unavailable", "Configuration provider is not configured")
        return ConfigurationService(self.configurations, authorization)

    def binding_service(self, authorization: RequestAuthorization, scope: Scope) -> BindingService:
        authorization.authorize(scope, "connection.manage", "bindings")
        if self.bindings is None:
            raise ActivationError("unavailable", "Binding provider is not configured")
        return BindingService(self.bindings, authorization)

    def package_import_service(
        self, authorization: RequestAuthorization, scope: Scope
    ) -> PackageImportService:
        authorization.authorize(scope, "package.import", "package-imports")
        if self.package_imports is None:
            raise ActivationError("unavailable", "Package import provider is not configured")
        return PackageImportService(self.package_imports, authorization)

    def package_transfer_service(
        self, authorization: RequestAuthorization, scope: Scope
    ) -> SecurePackageTransferService:
        # Dual-scope authz happens inside the service; require providers first.
        if self.package_imports is None or self.package_transfers is None:
            # Authorize source export lightly so missing provider is not an open probe
            # for unauthenticated callers — session already authenticated the org/env.
            authorization.authorize(scope, "package.export", "package-transfers")
            raise ActivationError("unavailable", "Package transfer provider is not configured")
        return SecurePackageTransferService(
            self.project_package_service(authorization),
            self.package_imports,
            self.package_transfers,
            authorization,
        )

    def materialization_service(
        self, authorization: RequestAuthorization, scope: Scope
    ) -> PackageMaterializationService:
        authorization.authorize(scope, "package.import", "package-imports")
        if self.package_imports is None or not isinstance(self.projects, MaterializationRepository):
            raise ActivationError("unavailable", "Materialization provider is not configured")
        return PackageMaterializationService(
            self.package_imports,
            self.projects,
            self.catalog,
            authorization,
            ProofActivationReadiness(
                self.catalog, self.capabilities, self.configurations, self.bindings
            ),
        )

    @contextmanager
    def task_form_service(self, authorization: TaskAuthorization) -> Iterator[TaskFormService]:
        if self.tasks_database is None:
            raise TaskError("unavailable", "Human task provider is not configured")
        service = TaskFormService(self.tasks_database, authorization, self.task_fields)
        try:
            yield service
        finally:
            service.close()

    @contextmanager
    def task_service(self, authorization: TaskAuthorization) -> Iterator[TaskService]:
        if self.tasks_database is None:
            raise TaskError("unavailable", "Human task provider is not configured")
        service = TaskService(self.tasks_database, authorization, self.task_assignments)
        try:
            yield service
        finally:
            service.close()

    def intake_service(self, authorization: RequestAuthorization) -> IntakeService:
        return IntakeService(self.intake, authorization)

    def catalog_service(self, authorization: RequestAuthorization) -> CatalogService:
        return CatalogService(self.catalog, self.intake, authorization, self.capabilities)

    def project_service(self, authorization: RequestAuthorization, scope: Scope) -> ProjectService:
        catalog = BuiltinActivityCatalog(
            scope, ScopedCatalog(self.catalog_service(authorization), scope)
        )
        return ProjectService(
            self.projects, authorization, AuthoringValidator(catalog, graph_v1="auto"), catalog
        )

    def activity_search(
        self,
        authorization: RequestAuthorization,
        scope: Scope,
        *,
        query: str = "",
        limit: int = 50,
        offset: int = 0,
    ) -> tuple[CatalogEntry, ...]:
        """Catalog search; Dev built-ins this deployment can run are listed first."""
        service = self.catalog_service(authorization)
        authorization.authorize(scope, "activity.read")
        builtins = tuple(
            item
            for item in BuiltinActivityCatalog(scope).palette(query)
            if set(item.runtime_requirements) <= self.graph_capabilities
        )
        listed = tuple(builtin_entry(scope, item) for item in builtins[offset : offset + limit])
        remaining = limit - len(listed)
        if remaining <= 0:
            return listed
        return listed + service.search(
            scope, query=query, limit=remaining, offset=max(0, offset - len(builtins))
        )

    def activation_service(self, authorization: RequestAuthorization) -> ActivationService:
        return ActivationService(
            self.activations,
            self.projects,
            authorization,
            self.activation_readiness(),
        )

    def activation_readiness(self) -> RoutedActivationReadiness:
        return RoutedActivationReadiness(
            ProofActivationReadiness(
                self.catalog, self.capabilities, self.configurations, self.bindings
            ),
            self.configurations,
            graph_capabilities=self.graph_capabilities,
            mock_fixtures=self.mock_fixtures,
            bindings=self.bindings,
        )

    def start_service(
        self, authorization: StartAuthorization, placement: Environment
    ) -> AsyncStartService | AsyncRoutedStartService:
        """Proof-only starts unless a graph runtime is configured; then route by release."""
        releases = ActivatedReleaseResolver(self.activations, self.bindings)
        proof = PlacedStartDispatcher(self.runtime, placement)
        if self.graph_starts is None:
            return AsyncStartService(self.starts, authorization, releases, proof)
        if not isinstance(self.runtime, GraphRuntimeGateway):
            raise StartError("unavailable", "Graph runtime is not configured")
        return AsyncRoutedStartService(
            self.starts,
            self.graph_starts,
            authorization,
            releases,
            proof,
            PlacedGraphStartDispatcher(self.runtime, placement),
        )

    def execution_receipt(
        self, scope: Scope, project_id: str, execution_id: str
    ) -> StartReceipt | GraphStartReceipt | None:
        """Internal scoped lookup across runtimes; callers must freshly authorize first."""
        receipt: StartReceipt | GraphStartReceipt | None = self.starts.execution(
            scope, project_id, execution_id
        )
        if receipt is None and self.graph_starts is not None:
            receipt = self.graph_starts.execution(scope, project_id, execution_id)
        return receipt

    async def graph_progress(
        self, placement: Environment, receipt: GraphStartReceipt
    ) -> ExecutionProgress:
        if not isinstance(self.runtime, GraphRuntimeGateway):
            raise StartError("unavailable", "Graph runtime is not configured")
        return await self.runtime.graph_progress(
            placement, receipt.plan, receipt.execution_id, receipt.dispatched
        )

    def attachment_service(
        self, authorization: RequestAuthorization
    ) -> DeploymentAttachmentService:
        return DeploymentAttachmentService(self.activations, authorization)

    def project_package_service(self, authorization: RequestAuthorization) -> ProjectPackageService:
        return ProjectPackageService(
            self.projects, self.catalog_service(authorization), authorization
        )
