"""Blob get/put activity contracts; business input never selects scope or operation ID."""

import re
from typing import Annotated, Literal, Protocol, get_args

from pydantic import Field, field_validator, model_validator

from nexusflow.contracts.models import Contract, Digest, Identifier, Scope

DEFAULT_MAX_BYTES = 1_048_576
HARD_MAX_BYTES = 4_194_304
OBJECT_KEY_PATTERN = r"^(?!.*(?:^|/|\\)\.\.(?:/|\\|$))[^\x00-\x1f\x7f\\]{1,1024}$"

BlobGetStatus = Literal["found", "not_found", "rejected"]
BlobPutStatus = Literal["written", "conflict", "rejected"]
BlobExecutionMode = Literal["live", "mock"]


def normalize_object_key(value: str) -> str:
    if type(value) is not str or re.fullmatch(OBJECT_KEY_PATTERN, value) is None:
        raise ValueError("Object key must be a bounded path/key without .. segments")
    return value


def _object_key(value: str) -> str:
    return normalize_object_key(value)


def _max_bytes(value: int) -> int:
    if type(value) is not int or not 1 <= value <= HARD_MAX_BYTES:
        raise ValueError("max_bytes must be between 1 and 4194304")
    return value


class BlobDestinationRequest(Contract):
    connection_id: Identifier
    connection_revision: Identifier
    operation_id: Identifier
    object_key: Annotated[str, Field(min_length=1, max_length=1024, repr=False)]
    operation: Literal["get", "put"]

    @field_validator("object_key")
    @classmethod
    def valid_key(cls, value: str) -> str:
        return _object_key(value)


class BlobGetActivityInput(Contract):
    connection_id: Identifier
    connection_revision: Identifier
    execution_mode: BlobExecutionMode
    fixture_digest: Digest | None = None
    object_key: Annotated[str, Field(min_length=1, max_length=1024, repr=False)]
    max_bytes: Annotated[int, Field(ge=1, le=HARD_MAX_BYTES)] = DEFAULT_MAX_BYTES
    content_type: Annotated[str, Field(min_length=1, max_length=128, repr=False)] | None = None

    @field_validator("object_key")
    @classmethod
    def valid_key(cls, value: str) -> str:
        return _object_key(value)

    @field_validator("max_bytes")
    @classmethod
    def valid_max(cls, value: int) -> int:
        return _max_bytes(value)

    @field_validator("content_type")
    @classmethod
    def valid_content_type(cls, value: str | None) -> str | None:
        if value is None:
            return None
        if type(value) is not str or not 1 <= len(value) <= 128:
            raise ValueError("content_type must be 1..128 characters")
        if any(ord(char) < 32 or ord(char) == 127 for char in value):
            raise ValueError("content_type must be printable")
        return value

    @model_validator(mode="after")
    def supported_combination(self) -> "BlobGetActivityInput":
        if (self.execution_mode == "mock") != (self.fixture_digest is not None):
            raise ValueError("Only mock execution requires a fixture digest")
        return self


class BlobGetActivityOutput(Contract):
    operation_id: Identifier
    execution_mode: BlobExecutionMode
    status: BlobGetStatus
    content_digest: Digest | None = None
    content_bytes: Annotated[int, Field(ge=0, le=HARD_MAX_BYTES)] | None = None
    content_type: Annotated[str, Field(min_length=1, max_length=128, repr=False)] | None = None

    @model_validator(mode="after")
    def summary_coherence(self) -> "BlobGetActivityOutput":
        if self.status == "found":
            if self.content_digest is None or self.content_bytes is None:
                raise ValueError("found results require content digest and size")
        elif self.content_digest is not None or self.content_bytes is not None:
            raise ValueError("non-found results omit content summary fields")
        return self


class BlobPutActivityInput(Contract):
    connection_id: Identifier
    connection_revision: Identifier
    execution_mode: BlobExecutionMode
    fixture_digest: Digest | None = None
    object_key: Annotated[str, Field(min_length=1, max_length=1024, repr=False)]
    content_digest: Digest
    content_bytes: Annotated[int, Field(ge=0, le=HARD_MAX_BYTES)]
    max_bytes: Annotated[int, Field(ge=1, le=HARD_MAX_BYTES)] = DEFAULT_MAX_BYTES
    content_type: Annotated[str, Field(min_length=1, max_length=128, repr=False)] | None = None

    @field_validator("object_key")
    @classmethod
    def valid_key(cls, value: str) -> str:
        return _object_key(value)

    @field_validator("max_bytes")
    @classmethod
    def valid_max(cls, value: int) -> int:
        return _max_bytes(value)

    @field_validator("content_type")
    @classmethod
    def valid_content_type(cls, value: str | None) -> str | None:
        if value is None:
            return None
        if type(value) is not str or not 1 <= len(value) <= 128:
            raise ValueError("content_type must be 1..128 characters")
        if any(ord(char) < 32 or ord(char) == 127 for char in value):
            raise ValueError("content_type must be printable")
        return value

    @model_validator(mode="after")
    def supported_combination(self) -> "BlobPutActivityInput":
        if (self.execution_mode == "mock") != (self.fixture_digest is not None):
            raise ValueError("Only mock execution requires a fixture digest")
        if self.content_bytes > self.max_bytes:
            raise ValueError("content_bytes exceeds max_bytes")
        return self


class BlobPutActivityOutput(Contract):
    operation_id: Identifier
    execution_mode: BlobExecutionMode
    status: BlobPutStatus
    content_digest: Digest | None = None
    content_bytes: Annotated[int, Field(ge=0, le=HARD_MAX_BYTES)] | None = None
    content_type: Annotated[str, Field(min_length=1, max_length=128, repr=False)] | None = None

    @model_validator(mode="after")
    def summary_coherence(self) -> "BlobPutActivityOutput":
        if self.status == "written":
            if self.content_digest is None or self.content_bytes is None:
                raise ValueError("written results require content digest and size")
        elif self.content_digest is not None or self.content_bytes is not None:
            raise ValueError("non-written results omit content summary fields")
        return self


class BlobProviderResult(Contract):
    """Private provider result; never serialize into Temporal activity output as-is."""

    operation_id: Identifier
    status: Literal["found", "not_found", "rejected", "written", "conflict"]
    content_digest: Digest | None = None
    content_bytes: Annotated[int, Field(ge=0, le=HARD_MAX_BYTES)] | None = None
    content_type: Annotated[str, Field(min_length=1, max_length=128, repr=False)] | None = None
    body: bytes = Field(default=b"", repr=False)


class BlobActivityLiveExecutor(Protocol):
    async def execute(
        self,
        scope: Scope,
        destination: BlobDestinationRequest,
        *,
        max_bytes: int,
        content_digest: str | None = None,
        content_bytes: int | None = None,
        content_type: str | None = None,
    ) -> BlobProviderResult: ...


class BlobActivityMockExecutor(Protocol):
    async def execute(
        self,
        scope: Scope,
        destination: BlobDestinationRequest,
        *,
        fixture_digest: str,
        max_bytes: int,
        content_digest: str | None = None,
        content_bytes: int | None = None,
        content_type: str | None = None,
    ) -> BlobProviderResult: ...


BlobActivityErrorCode = Literal[
    "invalid_request",
    "forbidden",
    "not_found",
    "fixture_mismatch",
    "unavailable",
    "timeout",
    "payload_too_large",
    "invalid_provider_result",
]


class BlobActivityError(Exception):
    def __init__(
        self, code: BlobActivityErrorCode, *, delivery_may_have_occurred: bool = False
    ) -> None:
        self.code: BlobActivityErrorCode = (
            code if type(code) is str and code in get_args(BlobActivityErrorCode) else "unavailable"
        )
        self.delivery_may_have_occurred = (
            delivery_may_have_occurred if type(delivery_may_have_occurred) is bool else True
        )
        self.retryable = False
        super().__init__("Blob activity failed")
