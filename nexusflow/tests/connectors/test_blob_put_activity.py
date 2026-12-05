"""Blob put activity maps written summaries and never returns provider bodies."""

from unittest.mock import AsyncMock

import pytest

from nexusflow.contracts.models import Scope
from nexusflow.modules.connectors.blob_activity import BlobPutActivityAdapter
from nexusflow.modules.connectors.blob_mock_types import BlobMockError
from nexusflow.modules.connectors.blob_types import BlobActivityError, BlobProviderResult

SCOPE = Scope(organization_id="acme", environment_id="dev")
PIN = "sha256:" + "a" * 64
CONTENT = "sha256:" + "b" * 64
PRIVATE = b"never-expose-provider-body"


def inputs(**changes):
    value = {
        "connection_id": "docs",
        "connection_revision": "v1",
        "execution_mode": "live",
        "object_key": "folder/report.pdf",
        "content_digest": CONTENT,
        "content_bytes": 12,
        "max_bytes": 1024,
    }
    value.update(changes)
    return value


@pytest.fixture
def ports():
    live, mock = AsyncMock(), AsyncMock()
    result = BlobProviderResult(
        operation_id="step-1",
        status="written",
        content_digest=CONTENT,
        content_bytes=12,
        content_type="application/pdf",
        body=PRIVATE,
    )
    live.execute.return_value = mock.execute.return_value = result
    return live, mock


async def failed(adapter, raw, code):
    with pytest.raises(BlobActivityError) as caught:
        await adapter.execute(SCOPE, "step-1", raw)
    error = caught.value
    assert error.code == code
    assert error.retryable is False
    assert error.delivery_may_have_occurred is False
    assert error.__suppress_context__


@pytest.mark.asyncio
async def test_written_summary_maps_digest_and_size_and_drops_body(ports):
    live, mock = ports
    result = await BlobPutActivityAdapter(live=live, mock=mock).execute(SCOPE, "step-1", inputs())
    assert result.model_dump() == {
        "operation_id": "step-1",
        "execution_mode": "live",
        "status": "written",
        "content_digest": CONTENT,
        "content_bytes": 12,
        "content_type": "application/pdf",
    }
    assert "body" not in result.model_dump()
    assert PRIVATE not in repr(result).encode() and PRIVATE not in result.model_dump_json().encode()
    scope, destination = live.execute.call_args.args
    assert scope == SCOPE and destination.operation == "put"
    assert destination.object_key == "folder/report.pdf"
    assert live.execute.call_args.kwargs == {
        "max_bytes": 1024,
        "content_digest": CONTENT,
        "content_bytes": 12,
        "content_type": None,
    }
    mock.execute.assert_not_called()


@pytest.mark.asyncio
async def test_mock_mode_is_pinned_and_identified_in_output(ports):
    live, mock = ports
    result = await BlobPutActivityAdapter(live=live, mock=mock).execute(
        SCOPE, "step-1", inputs(execution_mode="mock", fixture_digest=PIN)
    )
    assert result.execution_mode == "mock" and result.status == "written"
    assert mock.execute.call_args.kwargs["fixture_digest"] == PIN
    assert mock.execute.call_args.kwargs["content_digest"] == CONTENT
    assert mock.execute.call_args.kwargs["content_bytes"] == 12
    live.execute.assert_not_called()


@pytest.mark.asyncio
@pytest.mark.parametrize("status", ["conflict", "rejected"])
async def test_non_written_statuses_omit_content_fields(ports, status):
    live, _ = ports
    live.execute.return_value = BlobProviderResult(
        operation_id="step-1", status=status, body=b""
    )
    result = await BlobPutActivityAdapter(live=live).execute(SCOPE, "step-1", inputs())
    assert result.status == status
    assert result.content_digest is None and result.content_bytes is None
    assert result.content_type is None


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "code",
    ["fixture_mismatch", "payload_too_large", "forbidden", "not_found"],
)
async def test_mock_errors_map_to_closed_activity_errors(ports, code):
    live, mock = ports
    mock.execute.side_effect = BlobMockError(code)
    await failed(
        BlobPutActivityAdapter(live=live, mock=mock),
        inputs(execution_mode="mock", fixture_digest=PIN),
        code,
    )


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "change",
    [
        {"object_key": "../secret"},
        {"object_key": "a/../b"},
        {"execution_mode": "mock"},
        {"fixture_digest": PIN},
        {"content_bytes": 2048, "max_bytes": 1024},
        {"content_bytes": -1},
        {"max_bytes": 0},
    ],
)
async def test_invalid_business_input_fails_before_ports(change, ports):
    live, mock = ports
    await failed(BlobPutActivityAdapter(live=live, mock=mock), inputs(**change), "invalid_request")
    live.execute.assert_not_called()
    mock.execute.assert_not_called()


@pytest.mark.asyncio
@pytest.mark.parametrize("mode", ["live", "mock"])
async def test_missing_selected_port_never_falls_back(mode, ports):
    live, mock = ports
    adapter = BlobPutActivityAdapter(
        live=None if mode == "live" else live, mock=None if mode == "mock" else mock
    )
    await failed(
        adapter,
        inputs(execution_mode=mode, fixture_digest=PIN if mode == "mock" else None),
        "unavailable",
    )
