"""JSON map activity contracts; pure deterministic transform, no connections."""

from __future__ import annotations

import math
import re
from typing import Annotated, Literal, get_args

from pydantic import Field, JsonValue, field_validator, model_validator

from nexusflow.contracts.models import Contract, Digest, Identifier
from nexusflow.modules.project_versioning.canonical import canonical

# One or more non-empty JSON Pointer segments (RFC 6901 escapes ~0/~1).
POINTER_PATTERN = r"^(/([^/~]|~0|~1)+)+$"
_POINTER = re.compile(POINTER_PATTERN)
MAX_MAPPINGS = 50
MAX_NODES = 10000
MAX_DEPTH = 32
MAX_BYTES = 1048576


def bounded_json_object(value: object) -> dict[str, JsonValue]:
    """Require a JSON object with HTTP-like tree/byte bounds."""
    if type(value) is not dict:
        raise ValueError("JSON object required")
    pending: list[tuple[object, int]] = [(value, 0)]
    visited: set[int] = set()
    count = 0
    characters = 0
    while pending:
        item, depth = pending.pop()
        count += 1
        if count > MAX_NODES or depth > MAX_DEPTH:
            raise ValueError("JSON exceeds structural limits")
        if isinstance(item, (dict, list)) and type(item) in (dict, list):
            if len(item) + len(pending) + count > MAX_NODES:
                raise ValueError("JSON exceeds structural limits")
            if id(item) in visited:
                raise ValueError("JSON must be a tree")
            visited.add(id(item))
            if type(item) is dict:
                if any(type(key) is not str for key in item):
                    raise ValueError("JSON object keys must be strings")
                characters += sum(len(key) for key in item)
                pending.extend((child, depth + 1) for child in item.values())
            else:
                pending.extend((child, depth + 1) for child in item)
        elif item is not None and type(item) not in (str, int, float, bool):
            raise ValueError("JSON contains unsupported values")
        elif type(item) is float and not math.isfinite(item):
            raise ValueError("JSON contains unsupported values")
        elif type(item) is str:
            characters += len(item)
        if characters > MAX_BYTES:
            raise ValueError("JSON exceeds byte limit")
    if len(canonical(value).encode("utf-8")) > MAX_BYTES:
        raise ValueError("JSON exceeds byte limit")
    return value  # type: ignore[return-value]


def normalize_json_pointer(value: object) -> str:
    if type(value) is not str or _POINTER.fullmatch(value) is None:
        raise ValueError("JSON Pointer path required")
    if len(value) > 1024:
        raise ValueError("JSON Pointer path required")
    return value


def decode_pointer_token(token: str) -> str:
    return token.replace("~1", "/").replace("~0", "~")


def read_pointer(document: object, pointer: str) -> object:
    """Resolve an RFC 6901 JSON Pointer; raise KeyError when missing."""
    if pointer == "":
        return document
    if type(pointer) is not str or not pointer.startswith("/"):
        raise KeyError(pointer)
    current: object = document
    for raw in pointer[1:].split("/"):
        token = decode_pointer_token(raw)
        if type(current) is dict:
            if token not in current:
                raise KeyError(pointer)
            current = current[token]
        elif type(current) is list:
            if not token.isdigit():
                raise KeyError(pointer)
            index = int(token)
            if index < 0 or index >= len(current):
                raise KeyError(pointer)
            current = current[index]
        else:
            raise KeyError(pointer)
    return current


def write_pointer(document: dict[str, JsonValue], pointer: str, value: object) -> None:
    """Write value at a JSON Pointer, creating object parents only (not arrays)."""
    if type(pointer) is not str or pointer == "" or not pointer.startswith("/"):
        raise ValueError("JSON Pointer path required")
    tokens = [decode_pointer_token(part) for part in pointer[1:].split("/")]
    if any(token == "" for token in tokens):
        raise ValueError("JSON Pointer path required")
    current: dict[str, object] = document  # type: ignore[assignment]
    for token in tokens[:-1]:
        child = current.get(token)
        if child is None:
            nxt: dict[str, object] = {}
            current[token] = nxt
            current = nxt
        elif type(child) is dict:
            current = child  # type: ignore[assignment]
        else:
            raise ValueError("Target path parent must be an object")
    current[tokens[-1]] = value


class JsonFieldMapping(Contract):
    source_path: Annotated[str, Field(min_length=1, max_length=1024, repr=False)]
    target_path: Annotated[str, Field(min_length=1, max_length=1024, repr=False)]

    @field_validator("source_path", "target_path", mode="before")
    @classmethod
    def pointer(cls, value: object) -> str:
        return normalize_json_pointer(value)


class JsonMapActivityInput(Contract):
    execution_mode: Literal["live", "mock"]
    fixture_digest: Digest | None = None
    source: dict[str, JsonValue] = Field(repr=False)
    mappings: list[JsonFieldMapping] = Field(min_length=1, max_length=MAX_MAPPINGS)

    @field_validator("source", mode="before")
    @classmethod
    def bounded_source(cls, value: object) -> dict[str, JsonValue]:
        return bounded_json_object(value)

    @model_validator(mode="after")
    def supported_combination(self) -> JsonMapActivityInput:
        if (self.execution_mode == "mock") != (self.fixture_digest is not None):
            raise ValueError("Only mock execution requires a fixture digest")
        targets = [item.target_path for item in self.mappings]
        if len(targets) != len(set(targets)):
            raise ValueError("Mapping target paths must be unique")
        return self


class JsonMapActivityOutput(Contract):
    operation_id: Identifier
    execution_mode: Literal["live", "mock"]
    field_count: Annotated[int, Field(ge=1, le=MAX_MAPPINGS)]
    result: dict[str, JsonValue] = Field(repr=False)

    @field_validator("result", mode="before")
    @classmethod
    def bounded_result(cls, value: object) -> dict[str, JsonValue]:
        return bounded_json_object(value)


JsonMapErrorCode = Literal[
    "invalid_request",
    "missing_source_path",
    "fixture_mismatch",
    "unavailable",
]


class JsonMapError(Exception):
    def __init__(self, code: JsonMapErrorCode) -> None:
        self.code: JsonMapErrorCode = (
            code if type(code) is str and code in get_args(JsonMapErrorCode) else "unavailable"
        )
        self.retryable = False
        self.delivery_may_have_occurred = False
        super().__init__("JSON map activity failed")
