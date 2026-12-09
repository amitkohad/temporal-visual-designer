"""Pure calendar wait helpers; no Temporal worker."""

from datetime import UTC, datetime

import pytest

from nexusflow.modules.durable_runtime.wait_until import (
    absolute_instant,
    calendar_wait_fields,
    parse_iana_timezone,
    parse_until_wall_clock,
    remaining_seconds,
    sleep_timedelta_for_calendar,
)


def test_parses_wall_clock_and_iana_zone():
    until = parse_until_wall_clock("2026-12-10T09:30:00")
    zone = parse_iana_timezone("Asia/Kolkata")
    instant = absolute_instant(until, zone)
    assert instant.tzinfo is UTC
    assert instant.hour == 4  # 09:30 IST == 04:00 UTC


@pytest.mark.parametrize(
    "value",
    [
        "",
        "2026-12-10",
        "2026-12-10T09:30",
        "2026-12-10T09:30:00Z",
        "2026-12-10T09:30:00+05:30",
        "2026-13-01T00:00:00",
        1,
    ],
)
def test_rejects_invalid_until(value):
    with pytest.raises(ValueError):
        parse_until_wall_clock(value)


@pytest.mark.parametrize("value", ["", "Not/AZone", "UTC/Extra/Parts/Too", 1])
def test_rejects_invalid_timezone(value):
    with pytest.raises(ValueError):
        parse_iana_timezone(value)


def test_calendar_mapping_requires_exact_fields():
    until, zone = calendar_wait_fields({"until": "2026-12-10T09:30:00", "timezone": "UTC"})
    assert until == "2026-12-10T09:30:00"
    assert zone == "UTC"
    with pytest.raises(ValueError):
        calendar_wait_fields({"until": "2026-12-10T09:30:00", "timezone": "UTC", "seconds": 1})
    with pytest.raises(ValueError):
        calendar_wait_fields({"seconds": 1})


def test_remaining_seconds_clamps_past_targets():
    now = datetime(2026, 12, 10, 12, 0, tzinfo=UTC)
    past = datetime(2026, 12, 10, 11, 0, tzinfo=UTC)
    future = datetime(2026, 12, 10, 13, 0, tzinfo=UTC)
    assert remaining_seconds(now, past) == 0.0
    assert remaining_seconds(now, future) == 3600.0


def test_sleep_timedelta_uses_zone_offset():
    mapping = {"until": "2026-12-10T09:30:00", "timezone": "Asia/Kolkata"}
    # 09:30 IST == 04:00 UTC; thirty minutes earlier → 1800s sleep.
    now = datetime(2026, 12, 10, 3, 30, tzinfo=UTC)
    assert sleep_timedelta_for_calendar(mapping, now).total_seconds() == 1800.0
