# Tasks UI for the MVP slice (HT-T03a)

Scope: `web/src/Tasks.tsx` and the existing `web/src/task-api.ts` client against the `human_tasks` HTTP API (`GET /tasks`, `GET /tasks/{id}`, `GET`/`POST /tasks/{id}/form`, `POST /tasks/{id}/decisions`). `task-api.ts` already matched the backend contract and was not changed. App composition of the ReleaseControls deep link is in `web/src/App.tsx` / `web/src/app-session.ts`.

## Behavior added or verified

- Inbox filtered by `run_id`; the deep-link `initialRunId` prop seeds and follows the filter, including a shared `connection` session.
- Several concurrent pending tasks of one run are listed; deciding one leaves the others pending and sends exactly one decision request.
- Approve and reject send `command_id`, `expected_revision` and `decision`; the notice names the run that receives the outcome. The workflow routing itself is backend work (RT-T02a/HT-T05l) and is exercised on the live path below.
- Retry recovery: a lost or unavailable decision response is retried with the same `command_id` for the same task, decision and revision, so the backend's exact-retry receipt records one decision. Definitive responses (success, 4xx) discard the command.
- Stale revision (409): the task and form are reloaded, the new revision is shown, no state changed, and the next attempt uses the new revision with a fresh command. A task decided by someone else clears the detail and reports the status.
- Form-submit conflict reloads the form and keeps the user's edits to still-editable fields.
- Foreign or ineligible user (403): task state unchanged, safe message; the same on opening a task.
- Managed-form gate: approve is explained as blocked until the form is submitted, then succeeds at the new revision.

## App composition (HT-T03a-2)

- `App` mounts `ReleaseControls` with `onOpenTasks` when the Designer publish gate is ready.
- `onOpenTasks(runId)` stores the run id and switches to the Tasks view.
- Tasks receives `initialRunId={tasksRunFilter(taskRunId, activeRun, targetProjectId)}` and the shared `connection` session so the inbox opens filtered without a second Connect.
- Closing Tasks returns to Projects when a session exists.

Evidence: [App.tsx](../../web/src/App.tsx), [app-session.ts](../../web/src/app-session.ts), [App.tasks-deeplink.test.tsx](../../web/tests/App.tasks-deeplink.test.tsx), [app-session.test.ts](../../web/src/app-session.test.ts).

## Evidence (fake HTTP)

- `web/tests/Tasks.slice.test.tsx` and the existing `web/tests/Tasks.test.tsx`, run with `npx vitest run` in `web/`.
- `web/e2e/tasks.spec.ts` (Chromium with intercepted HTTP, including stale revision then reject): `npx playwright test e2e/tasks.spec.ts`.
- Backend behavior referenced from `nexusflow/tests/api/test_tasks.py` (retry, 409, 403/404 semantics).

## Live browser + Temporal (HT-T03a-3)

Shared with NF-T016d. Against `nexusflow-local serve --ui` on a real Temporal dev server (dev-mode token and mock connector only):

1. Build/publish/activate/start a `graph.v1` purchase slice until the canvas overlay reaches `waiting_approval`.
2. Click **Open tasks for this run** (App deep link; same session).
3. Assert the Tasks run filter equals the execution id, open the pending task, submit the managed form, approve.
4. Poll `GET .../executions/{id}/progress` until `run_state` and the `end` node are `completed` (Temporal outcome routing after approval).

Evidence: [mvp-slice.spec.ts](../../web/e2e-live/mvp-slice.spec.ts); run with `cd web && npm run build && npm run test:e2e:live` ([guide](../../docs/local-development.md#mvp-slice-acceptance-tests)).

## Remaining under HT-T03

- Inbox paging beyond the first 50 items, non-pending status views, delegation/reassignment UI and attachments stay under HT-T03 (not HT-T03a).
- Parent HT-T03a remains open only insofar as broader HT-T03 work is listed above; HT-T03a-1/2/3 are complete.
