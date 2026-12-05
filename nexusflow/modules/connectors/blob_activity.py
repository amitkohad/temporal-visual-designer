"""Internal blob get/put activity mapping; raw provider bodies never become outputs."""

import asyncio
import math
from typing import cast, get_args

from pydantic import TypeAdapter

from nexusflow.contracts.models import Identifier, Scope
from nexusflow.modules.connectors.blob_mock_types import BlobMockError
from nexusflow.modules.connectors.blob_types import (
    BlobActivityError,
    BlobActivityErrorCode,
    BlobActivityLiveExecutor,
    BlobActivityMockExecutor,
    BlobDestinationRequest,
    BlobGetActivityInput,
    BlobGetActivityOutput,
    BlobProviderResult,
    BlobPutActivityInput,
    BlobPutActivityOutput,
)
from nexusflow.modules.project_versioning.canonical import canonical


class _InvalidResult(Exception):
    pass


def _code(value: object) -> BlobActivityErrorCode:
    return (
        cast(BlobActivityErrorCode, value)
        if type(value) is str and value in get_args(BlobActivityErrorCode)
        else "unavailable"
    )


class _BlobActivityBase:
    def __init__(
        self,
        *,
        live: BlobActivityLiveExecutor | None = None,
        mock: BlobActivityMockExecutor | None = None,
        timeout_seconds: float = 30,
    ) -> None:
        if (
            type(timeout_seconds) not in (int, float)
            or not 0 < timeout_seconds <= 30
            or not math.isfinite(timeout_seconds)
        ):
            raise ValueError("Invalid blob activity timeout")
        self.live = live
        self.mock = mock
        self.timeout_seconds = float(timeout_seconds)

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

    async def _invoke(
        self,
        scope: Scope,
        destination: BlobDestinationRequest,
        *,
        execution_mode: str,
        fixture_digest: str | None,
        max_bytes: int,
        content_digest: str | None = None,
        content_bytes: int | None = None,
        content_type: str | None = None,
    ) -> BlobProviderResult:
        cancellation_count = 0
        task = asyncio.current_task()
        if task is not None:
            cancellation_count = task.cancelling()
        try:
            async with asyncio.timeout(self.timeout_seconds) as deadline:
                self._checkpoint(deadline, cancellation_count)
                if execution_mode == "mock":
                    if self.mock is None or fixture_digest is None:
                        raise BlobActivityError("unavailable") from None
                    result = await self.mock.execute(
                        scope,
                        destination,
                        fixture_digest=fixture_digest,
                        max_bytes=max_bytes,
                        content_digest=content_digest,
                        content_bytes=content_bytes,
                        content_type=content_type,
                    )
                else:
                    if self.live is None:
                        raise BlobActivityError("unavailable") from None
                    result = await self.live.execute(
                        scope,
                        destination,
                        max_bytes=max_bytes,
                        content_digest=content_digest,
                        content_bytes=content_bytes,
                        content_type=content_type,
                    )
                self._checkpoint(deadline, cancellation_count)
                if type(result) is not BlobProviderResult:
                    raise _InvalidResult
                return BlobProviderResult.model_validate(
                    {
                        "operation_id": result.operation_id,
                        "status": result.status,
                        "content_digest": result.content_digest,
                        "content_bytes": result.content_bytes,
                        "content_type": result.content_type,
                        "body": b"",  # never retain provider body in adapter output path
                    },
                    strict=True,
                )
        except BlobActivityError:
            raise
        except BlobMockError as error:
            raise BlobActivityError(_code(error.code)) from None
        except TimeoutError as error:
            raise BlobActivityError("timeout") from error
        except asyncio.CancelledError:
            raise
        except _InvalidResult:
            raise BlobActivityError("invalid_provider_result") from None
        except Exception:
            raise BlobActivityError("unavailable") from None


class BlobGetActivityAdapter(_BlobActivityBase):
    @staticmethod
    def _inputs(value: BlobGetActivityInput | dict[str, object]) -> BlobGetActivityInput:
        if type(value) is BlobGetActivityInput:
            raw = {
                "connection_id": value.connection_id,
                "connection_revision": value.connection_revision,
                "execution_mode": value.execution_mode,
                "fixture_digest": value.fixture_digest,
                "object_key": value.object_key,
                "max_bytes": value.max_bytes,
                "content_type": value.content_type,
            }
        elif type(value) is dict:
            raw = value
        else:
            raise ValueError
        selected = BlobGetActivityInput.model_validate(raw, strict=True)
        encoded = canonical(
            {
                "connection_id": selected.connection_id,
                "connection_revision": selected.connection_revision,
                "execution_mode": selected.execution_mode,
                "fixture_digest": selected.fixture_digest,
                "object_key": selected.object_key,
                "max_bytes": selected.max_bytes,
                "content_type": selected.content_type,
            }
        )
        return BlobGetActivityInput.model_validate_json(encoded, strict=True)

    async def execute(
        self, scope: Scope, operation_id: str, inputs: BlobGetActivityInput | dict[str, object]
    ) -> BlobGetActivityOutput:
        try:
            if type(scope) is not Scope:
                raise ValueError
            TypeAdapter(Identifier).validate_python(operation_id, strict=True)
            selected = self._inputs(inputs)
        except Exception:
            raise BlobActivityError("invalid_request") from None
        destination = BlobDestinationRequest(
            connection_id=selected.connection_id,
            connection_revision=selected.connection_revision,
            operation_id=operation_id,
            object_key=selected.object_key,
            operation="get",
        )
        result = await self._invoke(
            scope,
            destination,
            execution_mode=selected.execution_mode,
            fixture_digest=selected.fixture_digest,
            max_bytes=selected.max_bytes,
            content_type=selected.content_type,
        )
        if result.operation_id != operation_id:
            raise BlobActivityError("invalid_provider_result") from None
        if result.status not in {"found", "not_found", "rejected"}:
            raise BlobActivityError("invalid_provider_result") from None
        try:
            return BlobGetActivityOutput.model_validate(
                {
                    "operation_id": operation_id,
                    "execution_mode": selected.execution_mode,
                    "status": result.status,
                    "content_digest": result.content_digest if result.status == "found" else None,
                    "content_bytes": result.content_bytes if result.status == "found" else None,
                    "content_type": result.content_type if result.status == "found" else None,
                },
                strict=True,
            )
        except Exception:
            raise BlobActivityError("invalid_provider_result") from None


class BlobPutActivityAdapter(_BlobActivityBase):
    @staticmethod
    def _inputs(value: BlobPutActivityInput | dict[str, object]) -> BlobPutActivityInput:
        if type(value) is BlobPutActivityInput:
            raw = {
                "connection_id": value.connection_id,
                "connection_revision": value.connection_revision,
                "execution_mode": value.execution_mode,
                "fixture_digest": value.fixture_digest,
                "object_key": value.object_key,
                "content_digest": value.content_digest,
                "content_bytes": value.content_bytes,
                "max_bytes": value.max_bytes,
                "content_type": value.content_type,
            }
        elif type(value) is dict:
            raw = value
        else:
            raise ValueError
        selected = BlobPutActivityInput.model_validate(raw, strict=True)
        encoded = canonical(
            {
                "connection_id": selected.connection_id,
                "connection_revision": selected.connection_revision,
                "execution_mode": selected.execution_mode,
                "fixture_digest": selected.fixture_digest,
                "object_key": selected.object_key,
                "content_digest": selected.content_digest,
                "content_bytes": selected.content_bytes,
                "max_bytes": selected.max_bytes,
                "content_type": selected.content_type,
            }
        )
        return BlobPutActivityInput.model_validate_json(encoded, strict=True)

    async def execute(
        self, scope: Scope, operation_id: str, inputs: BlobPutActivityInput | dict[str, object]
    ) -> BlobPutActivityOutput:
        try:
            if type(scope) is not Scope:
                raise ValueError
            TypeAdapter(Identifier).validate_python(operation_id, strict=True)
            selected = self._inputs(inputs)
        except Exception:
            raise BlobActivityError("invalid_request") from None
        destination = BlobDestinationRequest(
            connection_id=selected.connection_id,
            connection_revision=selected.connection_revision,
            operation_id=operation_id,
            object_key=selected.object_key,
            operation="put",
        )
        result = await self._invoke(
            scope,
            destination,
            execution_mode=selected.execution_mode,
            fixture_digest=selected.fixture_digest,
            max_bytes=selected.max_bytes,
            content_digest=selected.content_digest,
            content_bytes=selected.content_bytes,
            content_type=selected.content_type,
        )
        if result.operation_id != operation_id:
            raise BlobActivityError("invalid_provider_result") from None
        if result.status not in {"written", "conflict", "rejected"}:
            raise BlobActivityError("invalid_provider_result") from None
        try:
            return BlobPutActivityOutput.model_validate(
                {
                    "operation_id": operation_id,
                    "execution_mode": selected.execution_mode,
                    "status": result.status,
                    "content_digest": (
                        result.content_digest if result.status == "written" else None
                    ),
                    "content_bytes": result.content_bytes if result.status == "written" else None,
                    "content_type": result.content_type if result.status == "written" else None,
                },
                strict=True,
            )
        except Exception:
            raise BlobActivityError("invalid_provider_result") from None
