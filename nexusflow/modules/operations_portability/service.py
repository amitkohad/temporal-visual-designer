"""Compose fake-port placement, admission, lifecycle and diagnostics for F10."""

from nexusflow.contracts.models import Scope
from nexusflow.modules.operations_portability.admission import FakeAdmissionPolicy
from nexusflow.modules.operations_portability.lifecycle import FakeLifecycle
from nexusflow.modules.operations_portability.placement import FakePlacementResolver
from nexusflow.modules.operations_portability.types import (
    AdmissionBudget,
    AdmissionDecision,
    DiagnosticsPort,
    DrainStatus,
    MetricSample,
    OperationsError,
    PinnedWork,
    PlacementOverride,
    PlacementTarget,
    ReadinessReport,
    TelemetryEvent,
)


class OperationsPortabilityService:
    """Minimal fake-port operations surface; no Azure or provisioning APIs."""

    def __init__(
        self,
        placement: FakePlacementResolver | None = None,
        admission: FakeAdmissionPolicy | None = None,
        diagnostics: DiagnosticsPort | None = None,
    ) -> None:
        self.placement = placement or FakePlacementResolver()
        self.admission = admission or FakeAdmissionPolicy()
        self.lifecycle = FakeLifecycle(self.placement, self.admission)
        self.diagnostics = diagnostics

    def register_scope(
        self,
        target: PlacementTarget,
        *,
        max_concurrent: int,
    ) -> None:
        self.placement.register(target)
        self.admission.configure(AdmissionBudget(scope=target.scope, max_concurrent=max_concurrent))

    def resolve_placement(
        self, scope: Scope, *, override: PlacementOverride | None = None
    ) -> PlacementTarget:
        return self.placement.resolve(scope, override=override)

    def admit(self, scope: Scope, *, work_id: str, release_id: str) -> PinnedWork:
        target = self.placement.resolve(scope)
        work = PinnedWork(
            work_id=work_id,
            scope=scope,
            placement=target,
            release_id=release_id,
        )
        self.lifecycle.pin_accepted(work)
        self._emit(
            TelemetryEvent(
                kind="admission",
                scope=scope,
                correlation_id=f"admit-{work_id}",
                recorded_at="1970-01-01T00:00:00Z",
                work_id=work_id,
                release_id=release_id,
                detail="Work admitted and pinned to trusted placement",
                attributes=(("task_queue", target.task_queue),),
            )
        )
        self._metric(
            MetricSample(
                name="admissions",
                value=1.0,
                scope=scope,
                recorded_at="1970-01-01T00:00:00Z",
                labels=(
                    ("organization_id", scope.organization_id),
                    ("environment_id", scope.environment_id),
                    ("release_id", release_id),
                    ("name", "admissions"),
                ),
            )
        )
        return work

    def try_admit(self, scope: Scope, *, work_id: str) -> AdmissionDecision:
        decision = self.admission.admit(scope, work_id=work_id)
        if not decision.admitted:
            self._emit(
                TelemetryEvent(
                    kind="rejection",
                    scope=scope,
                    correlation_id=f"reject-{work_id}",
                    recorded_at="1970-01-01T00:00:00Z",
                    work_id=work_id,
                    detail=decision.message,
                    attributes=(("code", decision.code),),
                )
            )
        return decision

    def readiness(self, scope: Scope, *, correlation_id: str, checked_at: str) -> ReadinessReport:
        report = self.lifecycle.report(scope, correlation_id=correlation_id, checked_at=checked_at)
        self._emit(
            TelemetryEvent(
                kind="readiness",
                scope=scope,
                correlation_id=correlation_id,
                recorded_at=checked_at,
                detail="ready" if report.ready else "not_ready",
                attributes=tuple(
                    (component.name, "ready" if component.ready else "not_ready")
                    for component in report.components
                ),
            )
        )
        return report

    def drain_status(self, scope: Scope) -> DrainStatus:
        return self.lifecycle.status(scope)

    def begin_drain(self, scope: Scope) -> DrainStatus:
        status = self.lifecycle.begin_drain(scope)
        self._emit(
            TelemetryEvent(
                kind="drain",
                scope=scope,
                correlation_id=f"drain-{scope.organization_id}-{scope.environment_id}",
                recorded_at="1970-01-01T00:00:00Z",
                detail=status.message,
                attributes=(("phase", status.phase),),
            )
        )
        return status

    def complete_restart(self, scope: Scope) -> DrainStatus:
        status = self.lifecycle.complete_restart(scope)
        self._emit(
            TelemetryEvent(
                kind="restart",
                scope=scope,
                correlation_id=f"restart-{scope.organization_id}-{scope.environment_id}",
                recorded_at="1970-01-01T00:00:00Z",
                detail=status.message,
                attributes=(("phase", status.phase),),
            )
        )
        return status

    def resume(self, scope: Scope, work_id: str) -> PinnedWork:
        return self.lifecycle.resume_pinned(scope, work_id)

    def diagnose_migration(self, scope: Scope, work_id: str) -> PlacementTarget:
        return self.lifecycle.diagnose_migration(scope, work_id)

    def finish(self, scope: Scope, work_id: str) -> None:
        self.lifecycle.finish_work(scope, work_id)

    def replace_placement_for_new_work(self, target: PlacementTarget) -> None:
        current = self.placement.resolve(target.scope)
        if (
            current.temporal_namespace == target.temporal_namespace
            and current.task_queue == target.task_queue
            and current.worker_pool == target.worker_pool
            and current.placement_generation >= target.placement_generation
        ):
            raise OperationsError(
                "conflict",
                "Replacement placement must advance generation or change routing",
            )
        self.placement.replace_for_new_work(target)
        self._emit(
            TelemetryEvent(
                kind="placement",
                scope=target.scope,
                correlation_id=(
                    f"placement-{target.scope.organization_id}-{target.scope.environment_id}"
                ),
                recorded_at="1970-01-01T00:00:00Z",
                detail="Placement updated for new work only",
                attributes=(
                    ("generation", str(target.placement_generation)),
                    ("task_queue", target.task_queue),
                ),
            )
        )

    def _emit(self, event: TelemetryEvent) -> None:
        if self.diagnostics is None:
            return
        self.diagnostics.emit_event(event)

    def _metric(self, sample: MetricSample) -> None:
        if self.diagnostics is None:
            return
        self.diagnostics.record_metric(sample)
