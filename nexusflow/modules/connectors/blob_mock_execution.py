"""Explicit, deterministic Dev-only blob mocks without a live execution fallback."""

import asyncio
import inspect
import math

from pydantic import TypeAdapter

from nexusflow.contracts.models import Digest, Identifier, Scope
from nexusflow.modules.connectors.blob_mock_scenarios import (
    blob_scenario_digest,
    checked_blob_scenario,
)
from nexusflow.modules.connectors.blob_mock_types import (
    BlobMockError,
    BlobMockGrant,
    BlobMockPolicy,
    BlobMockScenarios,
)
from nexusflow.modules.connectors.blob_types import (
    HARD_MAX_BYTES,
    BlobDestinationRequest,
    BlobProviderResult,
    normalize_object_key,
)


class BlobMockExecutor:
    """Use trusted Dev policy and private pinned fixtures; never select live adapters."""

    def __init__(
        self,
        policy: BlobMockPolicy,
        scenarios: BlobMockScenarios,
        *,
        timeout_seconds: float = 5,
        max_bytes: int = 1_048_576,
    ) -> None:
        if (
            type(timeout_seconds) not in (int, float)
            or not 0 < timeout_seconds <= 30
            or not math.isfinite(timeout_seconds)
            or type(max_bytes) is not int
            or not 1 <= max_bytes <= HARD_MAX_BYTES
        ):
            raise ValueError("Invalid blob mock limits")
        self.policy = policy
        self.scenarios = scenarios
        self.timeout_seconds = float(timeout_seconds)
        self.max_bytes = max_bytes

    @staticmethod
    def _scope(value: Scope) -> Scope:
        if type(value) is not Scope:
            raise ValueError
        return Scope.model_validate(
            {"organization_id": value.organization_id, "environment_id": value.environment_id},
            strict=True,
        )

    @staticmethod
    def _checkpoint(deadline: asyncio.Timeout, cancellation_count: int) -> None:
        task = asyncio.current_task()
        if task is not None and task.cancelling() > cancellation_count:
            raise asyncio.CancelledError
        expires = deadline.when()
        if deadline.expired() or (
            expires is not None and asyncio.get_running_loop().time() >= expires
        ):
            raise TimeoutError

    def _authorize(self, scope: Scope, connection_id: str) -> None:
        try:
            grant: object = self.policy.authorize(
                self._scope(scope), "connector.mock.execute", connection_id
            )
        except Exception as error:
            code = getattr(error, "code", None)
            if isinstance(error, PermissionError) or (
                type(code) is str and code in {"forbidden", "unauthenticated"}
            ):
                raise BlobMockError("forbidden") from None
            raise BlobMockError("unavailable") from None
        try:
            if inspect.iscoroutine(grant):
                grant.close()
                raise ValueError
            if type(grant) is not BlobMockGrant:
                raise ValueError
            if self._scope(grant.scope) != scope or type(grant.actor_id) is not str:
                raise ValueError
            TypeAdapter(Identifier).validate_python(grant.actor_id, strict=True)
            if type(grant.environment_kind) is not str or grant.environment_kind not in {
                "dev",
                "uat",
                "prod",
            }:
                raise ValueError
        except BlobMockError:
            raise
        except Exception:
            raise BlobMockError("unavailable") from None
        if grant.environment_kind != "dev":
            raise BlobMockError("forbidden") from None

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
    ) -> BlobProviderResult:
        try:
            selected_scope = self._scope(scope)
            selected = BlobDestinationRequest.model_validate(
                {
                    "connection_id": destination.connection_id,
                    "connection_revision": destination.connection_revision,
                    "operation_id": destination.operation_id,
                    "object_key": destination.object_key,
                    "operation": destination.operation,
                },
                strict=True,
            )
            TypeAdapter(Digest).validate_python(fixture_digest, strict=True)
            if type(max_bytes) is not int or not 1 <= max_bytes <= self.max_bytes:
                raise BlobMockError("invalid_request") from None
            self._authorize(selected_scope, selected.connection_id)
        except BlobMockError:
            raise
        except Exception:
            raise BlobMockError("invalid_request") from None

        cancellation_count = 0
        task = asyncio.current_task()
        if task is not None:
            cancellation_count = task.cancelling()
        try:
            async with asyncio.timeout(self.timeout_seconds) as deadline:
                self._checkpoint(deadline, cancellation_count)
                scenario = await self.scenarios.get(
                    selected_scope,
                    selected.connection_id,
                    selected.connection_revision,
                    selected.operation,
                )
                self._checkpoint(deadline, cancellation_count)
                if scenario is None:
                    raise BlobMockError("not_found") from None
                snap = checked_blob_scenario(scenario, max_bytes=self.max_bytes)
                if blob_scenario_digest(snap, max_bytes=self.max_bytes) != fixture_digest:
                    raise BlobMockError("fixture_mismatch") from None
                if (
                    snap.expected_object_key != normalize_object_key(selected.object_key)
                    or snap.operation != selected.operation
                ):
                    raise BlobMockError("fixture_mismatch") from None
                if selected.operation == "put":
                    if (
                        snap.expected_content_digest is not None
                        and snap.expected_content_digest != content_digest
                    ) or (
                        snap.expected_content_bytes is not None
                        and snap.expected_content_bytes != content_bytes
                    ):
                        raise BlobMockError("fixture_mismatch") from None
                    if content_bytes is not None and content_bytes > max_bytes:
                        raise BlobMockError("payload_too_large") from None
                if selected.operation == "get" and snap.status == "found":
                    if snap.content_bytes is None or snap.content_bytes > max_bytes:
                        raise BlobMockError("payload_too_large") from None
                if content_type is not None and snap.content_type not in (None, content_type):
                    raise BlobMockError("fixture_mismatch") from None
                self._checkpoint(deadline, cancellation_count)
                return BlobProviderResult.model_validate(
                    {
                        "operation_id": selected.operation_id,
                        "status": snap.status,
                        "content_digest": snap.content_digest,
                        "content_bytes": snap.content_bytes,
                        "content_type": snap.content_type,
                        "body": snap.body,
                    },
                    strict=True,
                )
        except BlobMockError:
            raise
        except TimeoutError as error:
            raise BlobMockError("timeout") from error
        except asyncio.CancelledError:
            raise
        except Exception:
            raise BlobMockError("unavailable") from None
