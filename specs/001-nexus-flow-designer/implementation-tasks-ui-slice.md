# Tasks UI for the MVP slice (HT-T03a, partial)

Scope: `web/src/Tasks.tsx` and the existing `web/src/task-api.ts` client against the `human_tasks` HTTP API (`GET /tasks`, `GET /tasks/{id}`, `GET`/`POST /tasks/{id}/form`, `POST /tasks/{id}/decisions`). `task-api.ts` already matched the backend contract and was not changed.

## Behavior added or verified

- Inbox filtered by `run_id`; the deep-link `initialRunId` prop seeds and follows the filter, including a shared `connection` session.
- Several concurrent pending tasks of one run are listed; deciding one leaves the others pending and sends exactly one decision request.
- Approve and reject send `command_id`, `expected_revision` and `decision`; the notice names the run that receives the outcome. The workflow routing itself is backend work (RT-T02a/HT-T05l) and is not exercised here.
- Retry recovery: a lost or unavailable decision response is retried with the same `command_id` for the same task, decision and revision, so the backend's exact-retry receipt records one decision. Definitive responses (success, 4xx) discard the command.
- Stale revision (409): the task and form are reloaded, the new revision is shown, no state changed, and the next attempt uses the new revision with a fresh command. A task decided by someone else clears the detail and reports the status.
- Form-submit conflict reloads the form and keeps the user's edits to still-editable fields.
- Foreign or ineligible user (403): task state unchanged, safe message; the same on opening a task.
- Managed-form gate: approve is explained as blocked until the form is submitted, then succeeds at the new revision.

## Evidence (fake HTTP only)

- `web/tests/Tasks.slice.test.tsx` (10 tests) and the existing `web/tests/Tasks.test.tsx`, run with `npx vitest run` in `web/` (28 files, 251 tests passing).
- `web/e2e/tasks.spec.ts` (2 Chromium tests with intercepted HTTP, including stale revision then reject): `npx playwright test e2e/tasks.spec.ts`.
- Backend behavior referenced from `nexusflow/tests/api/test_tasks.py` (retry, 409, 403/404 semantics).

These are fake-HTTP tests. They do not establish browser acceptance against `nexusflow-local serve --ui`, real Temporal outcome routing, or a live identity provider.

## Remaining under HT-T03a

- Mounting/composition in `web/src/App.tsx` and the ReleaseControls deep link (coordinator-owned; `App.tsx` already passes `initialRunId`).
- End-to-end use against the local launcher with `graph.v1` approvals in branches (needs RT-T03q, HT-T05l, NF-T015j; covered by NF-T016d).
- Inbox paging beyond the first 50 items and non-pending status views stay under HT-T03.
