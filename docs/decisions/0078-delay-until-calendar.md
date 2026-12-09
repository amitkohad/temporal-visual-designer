# ADR 0078: Delay-until calendar wait (proof.v1)

Status: accepted for a Designer palette entry and proof.v1 wait mapping that
sleeps until a timezone-aware wall-clock datetime. graph.v1 still rejects
`wait` (ADR 0073). Duration Wait (TVD-16) remains a separate palette entry.

## Decision

Keep two authoring shapes on the same proof wire kind `wait`:

| Palette | Visual kind | `input_mapping` | Runtime |
| --- | --- | --- | --- |
| Wait | `timer` | `{ "seconds": number }` (0–86400) | `workflow.sleep(timedelta(seconds=…))` |
| Delay until | `delay_until` | `{ "until": "YYYY-MM-DDTHH:MM:SS", "timezone": "<IANA>" }` | sleep remaining until absolute instant using `workflow.now()` |

`until` is a **naive** local wall-clock datetime (no `Z` / offset). `timezone` is
a required IANA zone (`zoneinfo`). Mixing `seconds` with `until`/`timezone` is
rejected. Unknown mapping keys are rejected for calendar waits.

Past targets sleep for zero seconds (continue immediately). Runtime must not use
wall-clock APIs other than Temporal `workflow.now()` so replay stays
deterministic. Preflight validates parseability and zone identity only — it does
not reject “past” times against host clock.

## Non-goals

- Widening graph.v1 to accept `wait`
- Recurring calendars, cron, business-hours calendars
- Binding `until` from workflow variables / expressions
- SQL execute or other connector work
