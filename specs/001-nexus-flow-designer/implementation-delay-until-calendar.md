# Delay until (calendar) wait (TVD-26)

Status: implemented and verified against **pure helper / preflight unit tests and
Vitest + jsdom**. This is **not** browser Chromium acceptance, graph.v1 wait
widen, recurring calendars, expression-bound `until`, or SQL execute.

## Contract choice (Wait vs Delay until)

Duration **Wait** (TVD-16) stays seconds-only on visual kind `timer`. Calendar
**Delay until** is a separate palette entry on visual kind `delay_until`. Both
rebuild to proof wire kind `wait`; mapping shape selects the runtime path
([ADR 0078](../../docs/decisions/0078-delay-until-calendar.md)):

| Palette | Visual | `input_mapping` | Runtime |
| --- | --- | --- | --- |
| Wait | `timer` | `{ seconds }` | `workflow.sleep(timedelta(seconds=…))` |
| Delay until | `delay_until` | `{ until, timezone }` | remaining sleep from `workflow.now()` |

ADR 0073 still rejects `wait` in graph.v1; both entries are `proofOnly`.

## What shipped

| Surface | Change |
| --- | --- |
| ADR / guide | `docs/decisions/0078-delay-until-calendar.md`, `docs/delay-until-calendar.md` |
| Runtime helpers | `nexusflow/modules/durable_runtime/wait_until.py` |
| Preflight / workflow | Calendar mapping compile; Temporal sleep via `workflow.now()` |
| Designer | Palette `delay_until`, `DelayUntilEditor`, insert/drop/projection/wire |

## Verification (honest evidence)

```sh
uv run pytest -q \
  nexusflow/tests/runtime/test_wait_until.py \
  nexusflow/tests/runtime/test_preflight.py -k calendar
cd web && npx vitest run src/activity-palette.test.ts \
  src/workflow-edit.test.ts src/project-projection.test.ts
```

Recorded locally this turn: **17** focused pytest cases green
(`test_wait_until.py` + calendar preflight); **43** Vitest cases green on the
suites above.

Covered acceptance:

- Palette exposes Delay until beside Wait; calendar/timezone keywords find it.
- Insert + configure writes `{ until, timezone }` only (no `seconds` mix).
- Projection round-trips visual `delay_until` through wire `wait`.
- Pure helpers clamp past targets to 0s sleep; IANA zone offsets apply.
- Preflight rejects mixed/invalid calendar mappings.

## Not verified / remaining

- Chromium / real Designer browser acceptance of palette insert + configure.
- Temporal time-skipping worker proof for calendar waits (helpers + preflight only).
- graph.v1 wait widen (explicitly deferred; ADR 0073 unchanged).
- Cron / recurrence / expression-bound until.
- Blob digest follow-up and SQL execute remain parked / disjoint.
