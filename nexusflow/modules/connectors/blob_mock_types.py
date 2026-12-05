"""Explicit Dev-only blob mock ports; fixtures and raw bodies are private host data."""

from dataclasses import dataclass, field
from typing import Literal, Protocol, get_args

from nexusflow.contracts.models import Scope


@dataclass(frozen=True)
class BlobMockGrant:
    scope: Scope
    actor_id: str
    environment_kind: Literal["dev", "uat", "prod"]


@dataclass(frozen=True)
class BlobMockScenario:
    scope: Scope
    connection_id: str
    connection_revision: str
    operation: Literal["get", "put"]
    expected_object_key: str = field(repr=False)
    status: Literal["found", "not_found", "rejected", "written", "conflict"]
    content_digest: str | None = None
    content_bytes: int | None = None
    content_type: str | None = field(default=None, repr=False)
    body: bytes = field(default=b"", repr=False)
    expected_content_digest: str | None = None
    expected_content_bytes: int | None = None


class BlobMockPolicy(Protocol):
    def authorize(self, scope: Scope, permission: str, connection_id: str) -> BlobMockGrant: ...


class BlobMockScenarios(Protocol):
    async def get(
        self, scope: Scope, connection_id: str, connection_revision: str, operation: str
    ) -> BlobMockScenario | None: ...


BlobMockErrorCode = Literal[
    "invalid_request",
    "forbidden",
    "not_found",
    "fixture_mismatch",
    "unavailable",
    "timeout",
    "payload_too_large",
    "invalid_provider_result",
]


class BlobMockError(Exception):
    def __init__(self, code: BlobMockErrorCode) -> None:
        self.code: BlobMockErrorCode = (
            code if type(code) is str and code in get_args(BlobMockErrorCode) else "unavailable"
        )
        self.retryable = False
        self.delivery_may_have_occurred = False
        super().__init__("Blob mock execution failed")
