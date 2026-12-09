"""Built-in activity descriptors served beside the scoped catalog (ADR 0073, F08-T05s).

Built-in HTTP JSON, blob get/put, SQL query/execute, and JSON map descriptors are metadata only:
they have no Python artifact, no publish operation and no worker capability of their own.
They are visible and pinnable in Dev, resolve to themselves without a source bundle, and
never widen what the scoped catalog serves for any other reference. Live HTTP/blob/SQL
egress, email, Temporal registration for JSON map, and custom activities are not
registered here.
"""

from collections.abc import Callable
from functools import cache
from typing import Protocol

from nexusflow.contracts.models import ActivityDescriptor, ActivityRef, Scope
from nexusflow.modules.connectors.activity_descriptor import http_json_activity_descriptor
from nexusflow.modules.connectors.blob_descriptor import (
    blob_get_activity_descriptor,
    blob_put_activity_descriptor,
)
from nexusflow.modules.connectors.json_map_descriptor import json_map_activity_descriptor
from nexusflow.modules.connectors.sql_descriptor import sql_query_activity_descriptor
from nexusflow.modules.connectors.sql_execute_descriptor import (
    sql_execute_activity_descriptor,
)
from nexusflow.modules.project_versioning.types import ResolvedArtifact

BUILTIN_PALETTE_ENVIRONMENTS: frozenset[str] = frozenset({"dev"})

_FACTORIES: tuple[Callable[[], ActivityDescriptor], ...] = (
    http_json_activity_descriptor,
    blob_get_activity_descriptor,
    blob_put_activity_descriptor,
    sql_query_activity_descriptor,
    sql_execute_activity_descriptor,
    json_map_activity_descriptor,
)


class PinnedCatalog(Protocol):
    """Descriptor lookup and artifact resolution for non-built-in activities."""

    def descriptor(self, reference: ActivityRef) -> ActivityDescriptor | None: ...

    def resolve(self, reference: ActivityRef) -> ResolvedArtifact | None: ...


@cache
def builtin_activity_refs() -> frozenset[ActivityRef]:
    return frozenset(factory().activity_ref for factory in _FACTORIES)


def builtin_activity_descriptors() -> tuple[ActivityDescriptor, ...]:
    """Fresh descriptors with deterministic content identity (equal across restarts)."""
    return tuple(factory() for factory in _FACTORIES)


def _builtin(reference: ActivityRef) -> ActivityDescriptor | None:
    try:
        if type(reference) is not ActivityRef or any(
            type(value) is not str
            for value in (reference.activity_id, reference.version, reference.artifact_digest)
        ):
            return None
        selected = ActivityRef.model_validate(
            {
                "activity_id": reference.activity_id,
                "version": reference.version,
                "artifact_digest": reference.artifact_digest,
            },
            strict=True,
        )
        if selected not in builtin_activity_refs():
            return None
        for descriptor in builtin_activity_descriptors():
            if descriptor.activity_ref == selected:
                return descriptor
    except Exception:
        return None
    return None


class BuiltinActivityCatalog:
    """Scope-bound catalog layering built-in descriptors over an optional scoped catalog.

    Compatible with `DescriptorCatalog` (authoring) and `ArtifactResolver` (publication). A
    built-in reference is served only in Dev and only when its pinned digest matches exactly;
    every other reference, and every reference outside Dev, is answered by `inner` alone.
    """

    def __init__(self, scope: Scope, inner: PinnedCatalog | None = None) -> None:
        self.scope = scope
        self.inner = inner

    @property
    def builtins_visible(self) -> bool:
        return self.scope.environment_id in BUILTIN_PALETTE_ENVIRONMENTS

    def palette(self, query: str = "") -> tuple[ActivityDescriptor, ...]:
        """Built-in descriptors offered by the authoring palette; empty outside Dev."""
        if not self.builtins_visible:
            return ()
        needle = query.strip().casefold()
        return tuple(
            descriptor
            for descriptor in builtin_activity_descriptors()
            if not needle
            or needle
            in " ".join(
                (
                    descriptor.display_name,
                    descriptor.activity_ref.activity_id,
                    descriptor.category,
                    descriptor.description,
                )
            ).casefold()
        )

    def descriptor(self, reference: ActivityRef) -> ActivityDescriptor | None:
        if self.builtins_visible:
            found = _builtin(reference)
            if found is not None:
                return found
        return None if self.inner is None else self.inner.descriptor(reference)

    def resolve(self, reference: ActivityRef) -> ResolvedArtifact | None:
        if self.builtins_visible:
            found = _builtin(reference)
            if found is not None:
                return ResolvedArtifact(found.activity_ref)
        return None if self.inner is None else self.inner.resolve(reference)
