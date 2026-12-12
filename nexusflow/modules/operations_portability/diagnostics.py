"""Synthetic DiagnosticsPort adapters (ADR 0084 / F10-A04 / NF-T014).

In-memory only. No Azure Monitor, App Insights, OTel exporters, or provisioning.
"""

from __future__ import annotations

from threading import Lock

from nexusflow.modules.operations_portability.types import (
    DiagnosticsPort,
    MetricSample,
    OperationsError,
    TelemetryEvent,
)

_FORBIDDEN_ATTRIBUTE_TOKENS = frozenset(
    {
        "secret",
        "password",
        "token",
        "apikey",
        "api_key",
        "authorization",
        "credential",
        "private_key",
        "connection_string",
    }
)

_FORBIDDEN_LABEL_KEYS = frozenset({"work_id", "run_id", "execution_id", "activity_id"})


def _normalize_token(value: str) -> str:
    return "".join(ch for ch in value.lower() if ch.isalnum() or ch == "_")


def _reject_secret_pairs(pairs: tuple[tuple[str, str], ...], *, where: str) -> None:
    for key, value in pairs:
        tokens = {_normalize_token(key), _normalize_token(value)}
        if tokens & _FORBIDDEN_ATTRIBUTE_TOKENS:
            raise OperationsError(
                "invalid_request",
                f"{where} must not include secret-bearing keys or values",
            )


def assert_diagnostics_port(port: object) -> DiagnosticsPort:
    """Runtime-checkable Protocol conformance helper for synthetic adapters."""
    if not isinstance(port, DiagnosticsPort):
        raise TypeError("Adapter does not satisfy DiagnosticsPort")
    return port


class MemoryDiagnostics:
    """In-memory synthetic diagnostics adapter for fake-port conformance."""

    def __init__(self, *, max_events: int = 10_000, max_metrics: int = 10_000) -> None:
        if max_events < 1 or max_metrics < 1:
            raise ValueError("Diagnostics buffers must be at least 1")
        self._events: list[TelemetryEvent] = []
        self._metrics: list[MetricSample] = []
        self._max_events = max_events
        self._max_metrics = max_metrics
        self._lock = Lock()

    def emit_event(self, event: TelemetryEvent) -> TelemetryEvent:
        _reject_secret_pairs(event.attributes, where="Telemetry attributes")
        detail_token = _normalize_token(event.detail)
        if any(token in detail_token for token in _FORBIDDEN_ATTRIBUTE_TOKENS):
            raise OperationsError(
                "invalid_request",
                "Telemetry detail must not include secret-bearing text",
            )
        with self._lock:
            if len(self._events) >= self._max_events:
                raise OperationsError("conflict", "Diagnostics event buffer is full")
            self._events.append(event)
        return event

    def record_metric(self, sample: MetricSample) -> MetricSample:
        for key, _value in sample.labels:
            if key in _FORBIDDEN_LABEL_KEYS:
                raise OperationsError(
                    "invalid_request",
                    "Metric labels must not include high-cardinality run identifiers",
                )
        _reject_secret_pairs(sample.labels, where="Metric labels")
        with self._lock:
            if len(self._metrics) >= self._max_metrics:
                raise OperationsError("conflict", "Diagnostics metric buffer is full")
            self._metrics.append(sample)
        return sample

    def events(self) -> tuple[TelemetryEvent, ...]:
        with self._lock:
            return tuple(self._events)

    def metrics(self) -> tuple[MetricSample, ...]:
        with self._lock:
            return tuple(self._metrics)


__all__ = [
    "MemoryDiagnostics",
    "assert_diagnostics_port",
]
