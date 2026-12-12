"""Activation readiness for `graph.v1` beside the unchanged proof interpreter (ADR 0073 s2).

The runtime version is chosen explicitly on the activation request. proof-runtime requests are
answered by `ProofActivationReadiness` without any change. A `graph.v1` request is checked
here: configuration, definition budget, graph structure through the runtime's own preflight,
the host-declared worker capabilities, and the pinned mock fixture of every built-in HTTP node.
Built-in activities have no catalog artifact, so they are never looked up or retained there.
"""

import asyncio
import json
from collections.abc import Awaitable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace

from pydantic import JsonValue, TypeAdapter

from nexusflow.contracts.graph import (
    GRAPH_REQUIRED_CAPABILITIES,
    GRAPH_RUNTIME_VERSION,
    HTTP_JSON_ACTIVITY_REF,
    HttpNodeInput,
)
from nexusflow.contracts.models import ActivityRef, Scope
from nexusflow.contracts.validation import ValidationIssue
from nexusflow.modules.connectors.builtin_catalog import (
    BUILTIN_PALETTE_ENVIRONMENTS,
    builtin_activity_descriptors,
    builtin_activity_refs,
)
from nexusflow.modules.connectors.mock_admin_types import HTTPMockFixtureStore
from nexusflow.modules.connectors.mock_scenarios import scenario_digest
from nexusflow.modules.durable_runtime.graph_preflight import validate_graph_plan_structure
from nexusflow.modules.durable_runtime.preflight import MAX_DEFINITION_BYTES, PlanError
from nexusflow.modules.durable_runtime.types import ReleaseBinding
from nexusflow.modules.package_promotion.binding_types import BindingRepositoryPort
from nexusflow.modules.package_promotion.readiness import (
    ProofActivationReadiness,
    binding_revision_issues,
)
from nexusflow.modules.package_promotion.types import ActivationRequest, ConfigurationCompatibility
from nexusflow.modules.project_versioning.types import ProjectContent, Release

_REFS = TypeAdapter(tuple[ActivityRef, ...])


def run_blocking[T](awaitable: Awaitable[T]) -> T:
    """Resolve a coroutine from synchronous activation code, inside or outside an event loop."""

    async def resolve() -> T:
        return await awaitable

    try:
        asyncio.get_running_loop()
    except RuntimeError:
        return asyncio.run(resolve())
    with ThreadPoolExecutor(max_workers=1) as pool:
        return pool.submit(asyncio.run, resolve()).result()


def _has_reference(value: JsonValue) -> bool:
    if isinstance(value, dict):
        return (
            "$ref" in value
            or "$dynamicRef" in value
            or any(_has_reference(child) for child in value.values())
        )
    return isinstance(value, list) and any(_has_reference(child) for child in value)


class RoutedActivationReadiness:
    """Route activation preflight by `ActivationRequest.runtime_version`."""

    def __init__(
        self,
        proof: ProofActivationReadiness,
        configurations: ConfigurationCompatibility,
        *,
        graph_capabilities: frozenset[str] = frozenset(),
        mock_fixtures: HTTPMockFixtureStore | None = None,
        bindings: BindingRepositoryPort | None = None,
    ) -> None:
        self.proof = proof
        self.configurations = configurations
        self.graph_capabilities = graph_capabilities
        self.mock_fixtures = mock_fixtures
        self.bindings = bindings

    def validate(
        self, scope: Scope, release: Release, request: ActivationRequest
    ) -> tuple[ValidationIssue, ...]:
        if request.runtime_version != GRAPH_RUNTIME_VERSION:
            return self.proof.validate(scope, release, request)
        return self._validate_graph(scope, release, request)

    def retain(self, scope: Scope, release: Release, usage_id: str) -> None:
        builtin = builtin_activity_refs()
        pinned = tuple(
            ref for ref in _REFS.validate_json(release.artifacts_json) if ref not in builtin
        )
        self.proof.retain(
            scope, replace(release, artifacts_json=_REFS.dump_json(pinned).decode()), usage_id
        )

    def _validate_graph(
        self, scope: Scope, release: Release, request: ActivationRequest
    ) -> tuple[ValidationIssue, ...]:
        issues: list[ValidationIssue] = []
        content = ProjectContent.model_validate_json(release.content_json)
        if (
            self.configurations.supports(
                scope,
                request.project_id,
                request.configuration_revision,
                content.configuration_schema,
            )
            is not True
        ):
            issues.append(
                ValidationIssue(
                    "/configuration_revision",
                    "invalid_configuration",
                    "Destination configuration is unavailable or invalid",
                )
            )
        issues.extend(binding_revision_issues(scope, request, self.bindings))
        binding = ReleaseBinding(
            scope.organization_id,
            scope.environment_id,
            release.release_id,
            release.executable_digest,
            request.configuration_revision,
            request.runtime_version,
            request.binding_revision_id,
        )
        if scope.environment_id not in BUILTIN_PALETTE_ENVIRONMENTS:
            issues.append(
                ValidationIssue(
                    "/runtime_version",
                    "incompatible_activity",
                    "The graph.v1 slice runs only in the Dev environment",
                )
            )
        missing = [
            item for item in GRAPH_REQUIRED_CAPABILITIES if item not in self.graph_capabilities
        ]
        if missing:
            issues.append(
                ValidationIssue(
                    "/runtime_version",
                    "missing_capability",
                    "Destination worker lacks capability " + ", ".join(missing),
                )
            )
        for index, workflow in enumerate(content.workflows):
            original_json = json.dumps(
                workflow.model_dump(mode="json"),
                sort_keys=True,
                separators=(",", ":"),
                allow_nan=False,
            )
            if len(original_json.encode()) > MAX_DEFINITION_BYTES:
                issues.append(
                    ValidationIssue(
                        f"/workflows/{index}",
                        "definition_limit",
                        "Workflow exceeds the selected interpreter's definition budget",
                    )
                )
            if _has_reference(workflow.input_schema):
                issues.append(
                    ValidationIssue(
                        f"/workflows/{index}/input_schema",
                        "unsupported_schema",
                        "Referenced input schemas are unsupported by this interpreter",
                    )
                )
            try:
                validate_graph_plan_structure(original_json, binding, scope)
            except PlanError:
                issues.append(
                    ValidationIssue(
                        f"/workflows/{index}",
                        "unsupported_workflow",
                        "Workflow is not executable by the selected interpreter",
                    )
                )
                continue
            issues.extend(self._fixture_issues(scope, index, workflow.model_dump(mode="json")))
        builtin = builtin_activity_refs()
        descriptors = {item.activity_ref: item for item in builtin_activity_descriptors()}
        for index, ref in enumerate(_REFS.validate_json(release.artifacts_json)):
            if ref not in builtin:
                issues.append(
                    ValidationIssue(
                        f"/artifacts/{index}",
                        "incompatible_activity",
                        "graph.v1 serves only built-in activities",
                    )
                )
                continue
            requirements = descriptors[ref].runtime_requirements
            if any(item not in self.graph_capabilities for item in requirements):
                issues.append(
                    ValidationIssue(
                        f"/artifacts/{index}",
                        "incompatible_activity",
                        "Destination worker cannot execute the pinned activity",
                    )
                )
        return tuple(issues)

    def _fixture_issues(
        self, scope: Scope, workflow_index: int, workflow: dict[str, JsonValue]
    ) -> list[ValidationIssue]:
        issues: list[ValidationIssue] = []
        nodes = workflow.get("nodes")
        if not isinstance(nodes, list):
            return issues
        for node_index, node in enumerate(nodes):
            if not isinstance(node, dict) or node.get(
                "activity_ref"
            ) != HTTP_JSON_ACTIVITY_REF.model_dump(mode="json"):
                continue
            path = f"/workflows/{workflow_index}/nodes/{node_index}/input_mapping/fixture_digest"
            mapping = node.get("input_mapping")
            try:
                pinned = HttpNodeInput.model_validate_json(json.dumps(mapping, allow_nan=False))
            except ValueError:
                continue
            if self.mock_fixtures is None:
                issues.append(
                    ValidationIssue(path, "missing_fixture", "Mock fixtures are not configured")
                )
                continue
            try:
                scenario = run_blocking(
                    self.mock_fixtures.get(scope, pinned.connection_id, pinned.connection_revision)
                )
            except Exception:
                raise OSError("Destination mock fixtures are unavailable") from None
            if scenario is None:
                issues.append(
                    ValidationIssue(
                        path, "missing_fixture", "The pinned mock fixture is not installed"
                    )
                )
            elif scenario_digest(scenario) != pinned.fixture_digest:
                issues.append(
                    ValidationIssue(
                        path,
                        "fixture_mismatch",
                        "The installed mock fixture differs from the pinned digest",
                    )
                )
        return issues
