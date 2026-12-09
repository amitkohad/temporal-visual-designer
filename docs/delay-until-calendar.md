# Delay until (calendar) wait

Walkthrough for ADR 0079. **Delay until** waits until a wall-clock datetime in an
IANA timezone. It is distinct from duration **Wait** (seconds).

## Authoring

| Field | Meaning |
| --- | --- |
| `until` | Local wall time `YYYY-MM-DDTHH:MM:SS` (no offset / `Z`) |
| `timezone` | IANA zone, e.g. `UTC`, `America/New_York`, `Asia/Kolkata` |

Designer palette entry **Delay until** inserts a proof.v1 `wait` node with the
calendar mapping (`proofOnly`; ADR 0073 keeps graph.v1 without wait).

## Runtime

At execution, the proof interpreter converts `until` + `timezone` to an absolute
instant and sleeps the remaining duration relative to Temporal `workflow.now()`.
Already-past targets complete immediately.

## Limits

Not graph.v1 wait, cron/recurrence, expression-bound until, or SQL execute.
Duration Wait remains the seconds-based palette entry.
