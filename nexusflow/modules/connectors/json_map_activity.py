"""Pure JSON map adapter; no network and no connection registry."""

from __future__ import annotations

from typing import cast, get_args

from pydantic import TypeAdapter

from nexusflow.contracts.models import Identifier
from nexusflow.modules.connectors.json_map_types import (
    JsonMapActivityInput,
    JsonMapActivityOutput,
    JsonMapError,
    JsonMapErrorCode,
    read_pointer,
    write_pointer,
)
from nexusflow.modules.project_versioning.canonical import canonical, digest


def apply_json_mappings(
    source: dict[str, object], mappings: list[tuple[str, str]]
) -> dict[str, object]:
    """Apply ordered pointer mappings into a fresh object; missing sources raise."""
    result: dict[str, object] = {}
    for source_path, target_path in mappings:
        try:
            value = read_pointer(source, source_path)
        except KeyError as error:
            raise JsonMapError("missing_source_path") from error
        try:
            write_pointer(result, target_path, value)  # type: ignore[arg-type]
        except ValueError as error:
            raise JsonMapError("invalid_request") from error
    return result


class JsonMapActivityAdapter:
    """Snapshot inputs, apply mappings, optionally pin expected result digest."""

    @staticmethod
    def _code(value: object) -> JsonMapErrorCode:
        return (
            cast(JsonMapErrorCode, value)
            if type(value) is str and value in get_args(JsonMapErrorCode)
            else "unavailable"
        )

    @staticmethod
    def _inputs(value: JsonMapActivityInput | dict[str, object]) -> JsonMapActivityInput:
        if type(value) is JsonMapActivityInput:
            raw = {
                "execution_mode": value.execution_mode,
                "fixture_digest": value.fixture_digest,
                "source": value.source,
                "mappings": [
                    {"source_path": item.source_path, "target_path": item.target_path}
                    for item in value.mappings
                ],
            }
        elif type(value) is dict:
            raw = value
        else:
            raise ValueError
        selected = JsonMapActivityInput.model_validate(raw, strict=True)
        encoded = canonical(
            {
                "execution_mode": selected.execution_mode,
                "fixture_digest": selected.fixture_digest,
                "source": selected.source,
                "mappings": [
                    {"source_path": item.source_path, "target_path": item.target_path}
                    for item in selected.mappings
                ],
            }
        )
        return JsonMapActivityInput.model_validate_json(encoded, strict=True)

    def execute(
        self, operation_id: str, inputs: JsonMapActivityInput | dict[str, object]
    ) -> JsonMapActivityOutput:
        try:
            TypeAdapter(Identifier).validate_python(operation_id, strict=True)
            selected = self._inputs(inputs)
        except Exception:
            raise JsonMapError("invalid_request") from None
        try:
            mapped = apply_json_mappings(
                selected.source,  # type: ignore[arg-type]
                [(item.source_path, item.target_path) for item in selected.mappings],
            )
            result = JsonMapActivityOutput.model_validate(
                {
                    "operation_id": operation_id,
                    "execution_mode": selected.execution_mode,
                    "field_count": len(selected.mappings),
                    "result": mapped,
                },
                strict=True,
            )
        except JsonMapError:
            raise
        except Exception:
            raise JsonMapError("unavailable") from None
        if selected.execution_mode == "mock":
            expected = selected.fixture_digest
            actual = digest(result.result)
            if expected != actual:
                raise JsonMapError("fixture_mismatch")
        return result
