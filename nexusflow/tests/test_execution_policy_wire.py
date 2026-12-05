"""ExecutionPolicy JSON stays compact and JS-canonical (no ``1.0`` tokens)."""

import json

import pytest
from pydantic import ValidationError

from nexusflow.contracts.models import ExecutionPolicy


def test_default_policy_dump_omits_additive_retry_fields():
    policy = ExecutionPolicy(timeout_seconds=30, maximum_attempts=1)
    assert policy.model_dump(mode="json") == {
        "timeout_seconds": 30,
        "maximum_attempts": 1,
    }
    encoded = json.dumps(policy.model_dump(mode="json"), sort_keys=True)
    assert "1.0" not in encoded and "2.0" not in encoded


def test_custom_backoff_serializes_fractional_coefficient():
    policy = ExecutionPolicy(
        timeout_seconds=30,
        maximum_attempts=4,
        backoff_coefficient=1.5,
        non_retryable_error_types=("ValidationError",),
    )
    assert policy.model_dump(mode="json") == {
        "timeout_seconds": 30,
        "maximum_attempts": 4,
        "backoff_coefficient": 1.5,
        "non_retryable_error_types": ["ValidationError"],
    }


def test_rejects_inverted_intervals_when_retrying():
    with pytest.raises(ValidationError):
        ExecutionPolicy(
            timeout_seconds=30,
            maximum_attempts=3,
            initial_interval_seconds=5,
            maximum_interval_seconds=1,
        )
