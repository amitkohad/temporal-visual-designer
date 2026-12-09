"""Dev-only blob mock executor: exact fixture digests, no live fallback."""

import hashlib
from unittest.mock import AsyncMock

import pytest

from nexusflow.contracts.models import Scope
from nexusflow.modules.connectors.blob_mock_execution import BlobMockExecutor
from nexusflow.modules.connectors.blob_mock_scenarios import (
    StaticBlobMockScenarios,
    blob_scenario_digest,
    checked_blob_scenario,
)
from nexusflow.modules.connectors.blob_mock_types import (
    BlobMockError,
    BlobMockGrant,
    BlobMockScenario,
)
from nexusflow.modules.connectors.blob_types import BlobDestinationRequest

SCOPE = Scope(organization_id="acme", environment_id="not-a-dev-name")
PRIVATE = b"private-fixture-body"
CONTENT_DIGEST = "sha256:" + hashlib.sha256(PRIVATE).hexdigest()


def get_scenario(**changes) -> BlobMockScenario:
    value = BlobMockScenario(
        scope=SCOPE,
        connection_id="docs",
        connection_revision="v1",
        operation="get",
        expected_object_key="folder/report.pdf",
        status="found",
        content_digest=CONTENT_DIGEST,
        content_bytes=len(PRIVATE),
        content_type="application/pdf",
        body=PRIVATE,
    )
    return BlobMockScenario(**{**value.__dict__, **changes})


def put_scenario(**changes) -> BlobMockScenario:
    value = BlobMockScenario(
        scope=SCOPE,
        connection_id="docs",
        connection_revision="v1",
        operation="put",
        expected_object_key="folder/report.pdf",
        status="written",
        content_digest=CONTENT_DIGEST,
        content_bytes=len(PRIVATE),
        content_type="application/pdf",
        body=PRIVATE,
        expected_content_digest=CONTENT_DIGEST,
        expected_content_bytes=len(PRIVATE),
    )
    return BlobMockScenario(**{**value.__dict__, **changes})


class Policy:
    def __init__(self) -> None:
        self.grant = BlobMockGrant(SCOPE, "worker-1", "dev")
        self.error: Exception | None = None
        self.calls: list[tuple[object, ...]] = []

    def authorize(self, scope, permission, connection_id):
        self.calls.append((scope, permission, connection_id))
        if self.error is not None:
            raise self.error
        return self.grant


def destination(*, operation: str = "get", **changes) -> BlobDestinationRequest:
    value = {
        "connection_id": "docs",
        "connection_revision": "v1",
        "operation_id": "run-1-step-1",
        "object_key": "folder/report.pdf",
        "operation": operation,
    }
    value.update(changes)
    return BlobDestinationRequest(**value)


@pytest.fixture
def ports():
    policy = Policy()
    scenarios = type("Scenarios", (), {})()
    scenarios.get = AsyncMock(return_value=get_scenario())
    return policy, scenarios


async def call(
    ports,
    *,
    executor=None,
    scope=SCOPE,
    dest=None,
    fixture_digest=None,
    max_bytes=1_048_576,
    content_digest=None,
    content_bytes=None,
    content_type=None,
    scenario=None,
):
    policy, scenarios = ports
    if scenario is not None:
        scenarios.get.return_value = scenario
    selected = dest or destination()
    digest = fixture_digest
    if digest is None:
        digest = blob_scenario_digest(checked_blob_scenario(scenarios.get.return_value))
    executor = executor or BlobMockExecutor(policy, scenarios)
    return await executor.execute(
        scope,
        selected,
        fixture_digest=digest,
        max_bytes=max_bytes,
        content_digest=content_digest,
        content_bytes=content_bytes,
        content_type=content_type,
    )


async def failure(ports, code, **kwargs):
    with pytest.raises(BlobMockError) as caught:
        await call(ports, **kwargs)
    assert caught.value.code == code
    assert caught.value.retryable is False
    assert caught.value.delivery_may_have_occurred is False
    assert caught.value.__suppress_context__


@pytest.mark.asyncio
async def test_dev_grant_and_exact_digest_return_private_provider_result(ports):
    result = await call(ports)
    assert result.operation_id == "run-1-step-1"
    assert result.status == "found"
    assert result.body == PRIVATE
    assert result.content_digest == CONTENT_DIGEST
    assert result.content_bytes == len(PRIVATE)
    assert ports[0].calls[0][1:] == ("connector.mock.execute", "docs")


@pytest.mark.asyncio
async def test_static_scenarios_require_exact_digest_match():
    scenario = checked_blob_scenario(get_scenario())
    catalog = StaticBlobMockScenarios((scenario,))
    policy = Policy()
    executor = BlobMockExecutor(policy, catalog)
    pin = blob_scenario_digest(scenario)
    result = await executor.execute(
        SCOPE,
        destination(),
        fixture_digest=pin,
        max_bytes=1_048_576,
    )
    assert result.status == "found" and result.body == PRIVATE
    with pytest.raises(BlobMockError) as caught:
        await executor.execute(
            SCOPE,
            destination(),
            fixture_digest="sha256:" + "0" * 64,
            max_bytes=1_048_576,
        )
    assert caught.value.code == "fixture_mismatch"


@pytest.mark.asyncio
@pytest.mark.parametrize("kind", ["uat", "prod"])
async def test_non_dev_grant_is_forbidden_before_lookup(ports, kind):
    ports[0].grant = BlobMockGrant(SCOPE, "worker-1", kind)
    await failure(ports, "forbidden")
    assert ports[1].get.await_count == 0


@pytest.mark.asyncio
async def test_fixture_digest_or_key_mismatch_is_closed(ports):
    await failure(ports, "fixture_mismatch", fixture_digest="sha256:" + "0" * 64)
    await failure(
        ports,
        "fixture_mismatch",
        dest=destination(object_key="other/path.pdf"),
    )


@pytest.mark.asyncio
async def test_get_found_payload_too_large_is_closed(ports):
    oversized = get_scenario(body=b"x" * 16, content_bytes=16, content_digest=None)
    await failure(ports, "payload_too_large", scenario=oversized, max_bytes=8)


@pytest.mark.asyncio
async def test_put_declared_size_over_max_bytes_is_payload_too_large(ports):
    scenario = put_scenario(expected_content_digest=None, expected_content_bytes=None)
    await failure(
        ports,
        "payload_too_large",
        scenario=scenario,
        dest=destination(operation="put"),
        content_digest=CONTENT_DIGEST,
        content_bytes=64,
        max_bytes=32,
    )


@pytest.mark.asyncio
async def test_put_expected_content_pin_mismatch_is_fixture_mismatch(ports):
    scenario = put_scenario()
    await failure(
        ports,
        "fixture_mismatch",
        scenario=scenario,
        dest=destination(operation="put"),
        content_digest="sha256:" + "b" * 64,
        content_bytes=len(PRIVATE),
    )


@pytest.mark.asyncio
async def test_missing_fixture_is_not_found_without_live_fallback(ports):
    ports[1].get.return_value = None
    await failure(ports, "not_found", fixture_digest="sha256:" + "c" * 64)


@pytest.mark.asyncio
async def test_fixture_digest_supports_bodies_above_one_mib_when_limits_raised():
    body = b"x" * (1_048_576 + 64)
    scenario = get_scenario(
        body=body,
        content_bytes=None,
        content_digest=None,
        content_type="application/octet-stream",
    )
    digest = blob_scenario_digest(scenario, max_bytes=2_097_152)
    executor = BlobMockExecutor(
        Policy(),
        StaticBlobMockScenarios((scenario,), max_bytes=2_097_152),
        max_bytes=2_097_152,
    )
    result = await executor.execute(
        SCOPE,
        destination(),
        fixture_digest=digest,
        max_bytes=2_097_152,
    )
    assert result.status == "found"
    assert result.content_bytes == len(body)
