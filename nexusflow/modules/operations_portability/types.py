"""Frozen F10 placement, admission, readiness, drain and diagnostics contracts.

Maps F10-A01–A05. Caller-supplied Temporal destinations are never trusted.
Provisioning, Azure SDK bindings and cluster migration stay out of this surface.
Telemetry correlation is bounded (ADR 0084); metric labels never carry run IDs.
"""

from typing import Annotated, Literal, Protocol, runtime_checkable

from pydantic import Field

from nexusflow.contracts.models import Contract, Identifier, Scope

WorkerPoolId = Identifier
PlacementGeneration = Annotated[int, Field(ge=1, lt=2**63)]
BudgetLimit = Annotated[int, Field(ge=0, lt=2**31)]
Timestamp = Annotated[str, Field(min_length=1, max_length=64)]
SafeDetail = Annotated[str, Field(min_length=1, max_length=512)]
SafeAttribute = Annotated[str, Field(min_length=1, max_length=128)]
MetricName = Annotated[str, Field(min_length=1, max_length=64)]

AdmissionCode = Literal[
    "admitted",
    "rejected_budget",
    "rejected_draining",
    "rejected_unknown_scope",
]
DrainPhase = Literal["accepting", "draining", "drained", "restarting"]
LifecyclePhase = DrainPhase
TelemetryKind = Literal[
    "admission",
    "rejection",
    "drain",
    "restart",
    "readiness",
    "placement",
]
MetricLabelKey = Literal[
    "organization_id",
    "environment_id",
    "project_id",
    "release_id",
    "name",
]


class OperationsError(Exception):
    """Stable error code with a safe, caller-visible explanation."""

    def __init__(self, code: str, message: str) -> None:
        self.code = code
        super().__init__(message)


class PlacementTarget(Contract):
    """Trusted routing for one organization/environment scope."""

    scope: Scope
    temporal_namespace: Identifier
    task_queue: Identifier
    worker_pool: WorkerPoolId
    placement_generation: PlacementGeneration


class PlacementOverride(Contract):
    """Optional hostile caller fields; any present value must be rejected."""

    temporal_namespace: Identifier | None = None
    task_queue: Identifier | None = None
    worker_pool: WorkerPoolId | None = None


class AdmissionBudget(Contract):
    """Independent per-scope concurrency budget (starts in flight)."""

    scope: Scope
    max_concurrent: BudgetLimit


class AdmissionDecision(Contract):
    admitted: bool
    scope: Scope
    code: AdmissionCode
    message: SafeDetail
    in_flight: Annotated[int, Field(ge=0, lt=2**31)]
    budget_remaining: Annotated[int, Field(ge=0, lt=2**31)]


class ReadinessComponent(Contract):
    name: Identifier
    ready: bool
    detail: SafeDetail


class ReadinessReport(Contract):
    ready: bool
    scope: Scope
    components: Annotated[tuple[ReadinessComponent, ...], Field(max_length=32)]
    correlation_id: Identifier
    checked_at: Timestamp


class DrainStatus(Contract):
    scope: Scope
    phase: DrainPhase
    accepted_work_ids: Annotated[tuple[Identifier, ...], Field(max_length=10_000)]
    rejecting_new: bool
    message: SafeDetail


class PinnedWork(Contract):
    """Accepted durable work retains its placement; silent remapping is forbidden."""

    work_id: Identifier
    scope: Scope
    placement: PlacementTarget
    release_id: Identifier


RecoveryDomain = Literal[
    "definitions",
    "artifacts",
    "tasks",
    "activations",
    "pinned_work",
]


class RecoveryResponsibility(Contract):
    """Documents what must survive drain/restart (F10-A03 / FR05); not a provisioner."""

    domain: RecoveryDomain
    retained_across_drain_restart: bool
    owner: SafeDetail
    detail: SafeDetail


@runtime_checkable
class PlacementResolver(Protocol):
    def resolve(
        self, scope: Scope, *, override: PlacementOverride | None = None
    ) -> PlacementTarget:
        """Return configured placement; reject any caller-supplied destination override."""
        ...


@runtime_checkable
class AdmissionPolicy(Protocol):
    def admit(self, scope: Scope, *, work_id: str) -> AdmissionDecision:
        """Admit or explicitly reject under the scope budget / drain phase."""
        ...

    def release(self, scope: Scope, *, work_id: str) -> None:
        """Free one admitted slot when work leaves the in-flight set."""
        ...


@runtime_checkable
class ReadinessReporter(Protocol):
    def report(self, scope: Scope, *, correlation_id: str, checked_at: str) -> ReadinessReport:
        """Emit readiness without secrets or high-cardinality run labels."""
        ...


@runtime_checkable
class DrainController(Protocol):
    def status(self, scope: Scope) -> DrainStatus: ...

    def begin_drain(self, scope: Scope) -> DrainStatus: ...

    def complete_restart(self, scope: Scope) -> DrainStatus:
        """Return to accepting after drain; preserve pinned accepted work."""
        ...


class TelemetryEvent(Contract):
    """Redacted diagnostic event; work IDs belong here, not on metric labels."""

    kind: TelemetryKind
    scope: Scope
    correlation_id: Identifier
    recorded_at: Timestamp
    work_id: Identifier | None = None
    project_id: Identifier | None = None
    release_id: Identifier | None = None
    detail: SafeDetail
    attributes: Annotated[
        tuple[tuple[SafeAttribute, SafeAttribute], ...], Field(max_length=16)
    ] = ()


class MetricSample(Contract):
    """Bounded-cardinality metric sample (no run/work IDs as labels)."""

    name: MetricName
    value: Annotated[float, Field(allow_inf_nan=False)]
    scope: Scope
    recorded_at: Timestamp
    labels: Annotated[tuple[tuple[MetricLabelKey, SafeAttribute], ...], Field(max_length=8)] = ()


@runtime_checkable
class DiagnosticsPort(Protocol):
    """Synthetic diagnostics adapter surface (F10-A04 / NF-T014)."""

    def emit_event(self, event: TelemetryEvent) -> TelemetryEvent:
        """Record a redacted correlated event; reject secret-bearing attributes."""
        ...

    def record_metric(self, sample: MetricSample) -> MetricSample:
        """Record a metric with bounded labels only."""
        ...

    def events(self) -> tuple[TelemetryEvent, ...]:
        """Return recorded events in order (test/snapshot aid)."""
        ...

    def metrics(self) -> tuple[MetricSample, ...]:
        """Return recorded metric samples in order (test/snapshot aid)."""
        ...
