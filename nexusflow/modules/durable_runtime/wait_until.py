"""Pure calendar wait helpers for proof.v1 delay-until (ADR 0078)."""

from __future__ import annotations

import re
from datetime import UTC, datetime, timedelta
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

# Naive local wall clock: YYYY-MM-DDTHH:MM:SS (seconds required; no offset/Z/fraction).
UNTIL_PATTERN = re.compile(r"^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})$")
TIMEZONE_PATTERN = re.compile(r"^[A-Za-z0-9_+\-]+(?:/[A-Za-z0-9_+\-]+)*$")
MAX_TIMEZONE_LENGTH = 64


def parse_until_wall_clock(value: object) -> datetime:
    """Parse a naive wall-clock datetime; raise ValueError when invalid."""
    if type(value) is not str or UNTIL_PATTERN.fullmatch(value) is None:
        raise ValueError("until must be YYYY-MM-DDTHH:MM:SS without timezone offset")
    try:
        return datetime.strptime(value, "%Y-%m-%dT%H:%M:%S")
    except ValueError as error:
        raise ValueError("until must be a valid calendar datetime") from error


def parse_iana_timezone(value: object) -> ZoneInfo:
    """Parse an IANA timezone id; raise ValueError when invalid."""
    if (
        type(value) is not str
        or not value
        or len(value) > MAX_TIMEZONE_LENGTH
        or TIMEZONE_PATTERN.fullmatch(value) is None
    ):
        raise ValueError("timezone must be an IANA zone id")
    try:
        return ZoneInfo(value)
    except ZoneInfoNotFoundError as error:
        raise ValueError("timezone must be an IANA zone id") from error


def absolute_instant(until: datetime, zone: ZoneInfo) -> datetime:
    """Attach zone to a naive wall clock and return a UTC-aware instant."""
    if until.tzinfo is not None:
        raise ValueError("until must be YYYY-MM-DDTHH:MM:SS without timezone offset")
    localized = until.replace(tzinfo=zone)
    return localized.astimezone(UTC)


def remaining_seconds(now: datetime, target: datetime) -> float:
    """Return non-negative seconds from now to target (Temporal-safe sleep length)."""
    if now.tzinfo is None or target.tzinfo is None:
        raise ValueError("now and target must be timezone-aware")
    delta = target - now.astimezone(UTC)
    seconds = delta.total_seconds()
    return 0.0 if seconds <= 0 else seconds


def calendar_wait_fields(mapping: object) -> tuple[str, str]:
    """Validate calendar wait mapping; return (until, timezone) strings."""
    if type(mapping) is not dict:
        raise ValueError("Wait calendar mapping must be an object")
    keys = set(mapping)
    if keys != {"until", "timezone"}:
        raise ValueError("Wait calendar mapping requires until and timezone only")
    until = parse_until_wall_clock(mapping["until"])
    zone = parse_iana_timezone(mapping["timezone"])
    absolute_instant(until, zone)  # fold/DST validity
    assert type(mapping["until"]) is str and type(mapping["timezone"]) is str
    return mapping["until"], mapping["timezone"]


def sleep_timedelta_for_calendar(mapping: dict[str, object], now: datetime) -> timedelta:
    """Build a Temporal sleep duration for a calendar wait mapping."""
    until_text, zone_text = calendar_wait_fields(mapping)
    target = absolute_instant(parse_until_wall_clock(until_text), parse_iana_timezone(zone_text))
    return timedelta(seconds=remaining_seconds(now, target))
