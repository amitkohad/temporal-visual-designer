# Run the local API and Temporal worker

This launcher starts the Python API and a real Temporal proof worker on your workstation. The separate [React workspace](react-designer.md#connect-to-dev-projects) can load Dev projects and save presentation metadata through this API. The `local-demo` profile explicitly generates synthetic local credentials; it does not connect to Entra or configure a production tenant.

Prerequisites: Python 3.12 or 3.13, uv, and Temporal CLI 1.9.1. Put `temporal` on PATH, set `NEXUSFLOW_TEMPORAL_CLI` to its executable, or pass `--temporal-cli` to `serve`. The launcher does not download a CLI or adopt an existing Temporal server. See the [official Temporal CLI documentation](https://docs.temporal.io/cli) for installation.

From the repository directory:

```sh
uv sync --locked
uv run nexusflow-local init
uv run nexusflow-local serve
```

The API listens at `http://127.0.0.1:8000`, and the owned headless Temporal server uses loopback port 7233. Both ports must be free, distinct and between 1024 and 65535. Use `--api-port` and `--temporal-port` for a new installation if necessary; keep the Temporal port unchanged on subsequent runs. The API starts only after the Temporal worker and backend have initialized. `/health` is process liveness; a completed start/status check exercises dependencies.

### Hosted Dev UI (same origin)

For an internal business pilot, build the React workspace once and serve it from the
same loopback process as the API (no separate Vite terminal):

```sh
cd web && npm ci && npm run build && cd ..
uv run nexusflow-local enable-tasks
uv run nexusflow-local serve --ui
```

Open the printed `url` (default `http://127.0.0.1:8000`). Browser `/api` calls stay
same-origin. Pass `--ui-dir PATH` if the build output is not `web/dist`. Missing builds
fail closed before Temporal starts. See the [pilot runbook](pilot-runbook.md) for
token Connect, Sample→Projects→Release→Tasks click-through and `.nexusflow-local`
backup. This remains local-demo packaging, not Entra or production hosting.

In another terminal, issue a one-hour local bearer token and inspect the seeded project. PowerShell example:

```powershell
$localDemoToken = uv run nexusflow-local token
$localDemoHeaders = @{ Authorization = "Bearer $localDemoToken" }
$localDemoBase = "http://127.0.0.1:8000/api/v1/organizations/local-demo/environments/dev"
Invoke-RestMethod "$localDemoBase/projects" -Headers $localDemoHeaders
Invoke-RestMethod "$localDemoBase/projects/welcome" -Headers $localDemoHeaders
Invoke-RestMethod "$localDemoBase/projects/welcome/activation" -Headers $localDemoHeaders
```

`init` creates and activates project `welcome` with workflow `welcome` (start → one-second durable wait → end). Start it and inspect status:

```powershell
$localDemoBody = @{ workflow_id = "welcome"; idempotency_key = "first-demo-run"; input = @{} } | ConvertTo-Json
$localDemoRun = Invoke-RestMethod "$localDemoBase/projects/welcome/executions" -Method Post -Headers $localDemoHeaders -ContentType "application/json" -Body $localDemoBody
Invoke-RestMethod "$localDemoBase/projects/welcome/executions/$($localDemoRun.execution_id)" -Headers $localDemoHeaders
```

Query again if the workflow is still waiting. Repeating the same start request/key returns the same accepted execution, including after a clean restart. Use a different key to create another execution. Tokens are printed only by `token`; request access logging is disabled by the local host. Keep bearer values out of screenshots or checked-in scripts. A refreshed token can be issued while the launcher is running; lifetime can be set with `--lifetime-seconds` (1–86400).

Stop gracefully from the other terminal:

```sh
uv run nexusflow-local stop
```

`stop` requests shutdown for this initialized local installation. The API exits, repositories close, and the worker/server/journal unwind their owned contexts. Ctrl+C is also supported interactively. Prefer graceful stop to force-killing the process; in-flight workflow state is durable, but force termination is not a clean-shutdown acceptance case. A stop request targets a running launcher, not a service manager or scheduled future launch.

By default all state is under `.nexusflow-local/`, which is ignored by Git. Every command accepts `--state-dir PATH`; use the same directory and ports on restart. A custom state directory should remain private and outside version control.

| File | Purpose |
|---|---|
| `settings.json` | Profile, organization and installation identity |
| `private-key.pem`, `public-jwks.json` | Installation-specific synthetic signing material |
| `identity.db` | Directory binding, local membership, Dev grant and registry placements |
| `projects.db`, `catalog.db`, `intake.db` | Projects/releases and catalog/intake state |
| `activations.db`, `starts.db` | Active project snapshots and start intents |
| `runtime-identity.json` | Exact persistent runtime destination identity |
| `debugger.json`, `debug-sessions.db` | Optional installation-bound debugger profile, frozen sessions and command receipts |
| `temporal.db`, `dispatch.db` | Real Temporal history and permanent dispatch journal |
| `.launcher.lock` | Exclusive init/serve ownership lock |
| `.stop-request` | Transient installation-bound stop request |

Re-running `init` validates existing state and leaves keys, project edits and grants untouched. It does not reset the example or restore revoked access. Unknown populated directories, incomplete initialization, mismatched signing material, changed runtime destination, occupied ports, or a missing member of the Temporal/journal database pair fail closed. There is no automatic destructive recovery. Preserve partial state for investigation; create a separate new directory for a genuinely new demo.

The whole directory is one recovery unit. Do not independently delete or replace its databases or keys. Permanent dispatch receipts prevent duplicate starts; they do not make completed Temporal history readable forever after its configured retention expires. Backups/recovery automation and production retention policies remain future work.

## Enable the `graph.v1` slice

`graph.v1` runs decision, approval and built-in HTTP JSON nodes beside the unchanged `proof.v1` runtime. It requires the managed-approval and mock-fixture profiles. Stop the launcher, then run:

```sh
uv run nexusflow-local enable-tasks
uv run nexusflow-local enable-mock-fixtures
uv run nexusflow-local enable-graph
uv run nexusflow-local serve
```

`enable-graph` writes `graph-runtime.json` and `graph-starts.db`, and creates nothing when a prerequisite is missing. `serve` loads it read-only and fails before startup if either file is missing or invalid; it never recreates state. With it enabled, `serve` registers the `graph.v1` workflow and the mock-only HTTP activity on the same worker as `proof.v1`.

- `GET /activities` lists the built-in `nexus.http.json` descriptor first (Dev only, and only when the deployment can run it).
- Activate a release as `graph.v1` by sending `"runtime_version": "graph.v1"` in the activation request. Activation checks the graph plan structure, the `connector.http.json.v1` capability, and that every HTTP node's `fixture_digest` equals the installed mock fixture for its connection revision; each problem is reported as a located validation issue and nothing is activated.
- Starts route by the activated runtime version. `GET /projects/{project_id}/executions/{execution_id}/progress` (`run.read`) returns payload-free per-node progress for `graph.v1` runs and `404` for `proof.v1` runs.
- Mock fixtures are keyed by connection revision, so two HTTP nodes that need different fixtures must use two connections.
- Limits: a release that pins the built-in HTTP activity still cannot be activated as `proof.v1`; schedule, webhook and form-start ingress follow the active release `runtime_version` (same routed start factory as manual starts); Dev debug sessions run `graph.v1` releases when `enable-debugger` is also set (the route-inspection endpoint is `GET /projects/{project_id}/debug-sessions/{session_id}/steps/{node_id}/route`).

`uv run pytest nexusflow/tests/local/test_graph_profile.py nexusflow/tests/api/test_graph_slice.py` covers the profile and the API; `uv run pytest -m integration nexusflow/tests/runtime/test_local_graph_integration.py` runs the slice through the real CLI, socket and Temporal dev server. This is a mock-connector local-demo composition, not browser, Entra or production acceptance.

### MVP slice acceptance tests

- API level (NF-T016c): `uv run pytest -m integration nexusflow/tests/system/test_mvp_slice.py` starts the real launcher with every profile enabled on a real Temporal dev server and drives the golden `mvp-slice` graph through signed HTTP, including both decision routes, a worker restart mid-run, a `proof.v1` run alongside, and a Dev debug session on the activated release.
- Browser level (NF-T016d): `cd web && npm run build && npm run test:e2e:live` (needs `npx playwright install chromium` and the Temporal CLI on `PATH`). Playwright global setup builds a fresh state directory, starts `nexusflow-local serve --ui` through `nexusflow/tests/system/live_stack.py` and stops it afterwards. The run records a trace and one video per tab under `web/test-results-live/`. Committed acceptance copies live under [`web/e2e-live/evidence/`](../web/e2e-live/evidence/README.md). CI runs the same command after `npm run build` in [`.github/workflows/e2e-live.yml`](../.github/workflows/e2e-live.yml). The local launcher raises the per-organization admission limit to 6000 requests per minute so the browser's polling does not trip the default 120. Dev-mode local-demo token and mock connector only.

## Enable managed approvals

Stop the launcher before enabling this optional feature, then run:

```sh
uv run nexusflow-local enable-tasks
uv run nexusflow-local serve
```

Use the same `--state-dir` on every command if you configured a custom directory. Enabling creates `human-tasks.json`, `tasks.db` and `task-completions.db`, and adds the Dev `local-task-participant` grant for the existing synthetic user. When Hosted Dev Entra pilot settings list author object IDs, serving with tasks enabled also grants Dev `task_participant` for those OIDs on the Entra organization and allows them as assignees. With Graph credentials and `NEXUSFLOW_ENTRA_ASSIGNEE_GROUP_IDS`, allowlisted groups expand among those author OIDs; without Graph, groups still fail closed. Temporal managed creation remains on `local-demo` only. Ordinary `init` does not enable tasks. Repeating enable leaves grants and data unchanged, including revoked access. Missing enabled stores or partial provisioning fail closed; preserve all files for recovery rather than deleting a marker to reset the feature.

In a second PowerShell terminal, obtain `$localDemoHeaders` and `$localDemoBase` as above. From the repository root, publish and activate the supplied sample project:

```powershell
$localApprovalProject = Invoke-RestMethod "$localDemoBase/projects" -Method Post -Headers $localDemoHeaders -ContentType "application/json" -Body (Get-Content examples/local-approval-project.json -Raw)
$localApprovalPublish = @{ source_revision = $localApprovalProject.revision; idempotency_key = "approval-release-1" } | ConvertTo-Json
$localApprovalRelease = Invoke-RestMethod "$localDemoBase/projects/welcome-approval/releases" -Method Post -Headers $localDemoHeaders -ContentType "application/json" -Body $localApprovalPublish
$localApprovalActivation = @{ project_id = "welcome-approval"; release_id = $localApprovalRelease.release_id; configuration_revision = "local-v1"; operation_id = "approval-activation-1"; expected_revision = 0 } | ConvertTo-Json
Invoke-RestMethod "$localDemoBase/projects/welcome-approval/activation" -Method Post -Headers $localDemoHeaders -ContentType "application/json" -Body $localApprovalActivation
$localApprovalStart = @{ workflow_id = "approval-demo"; idempotency_key = "approval-run-1" } | ConvertTo-Json
$localApprovalRun = Invoke-RestMethod "$localDemoBase/projects/welcome-approval/executions" -Method Post -Headers $localDemoHeaders -ContentType "application/json" -Body $localApprovalStart
$localApprovalInbox = Invoke-RestMethod "$localDemoBase/tasks?status=pending&run_id=$($localApprovalRun.execution_id)" -Headers $localDemoHeaders
$localApprovalInbox.items
```

Query the inbox again if task creation is still in progress. Once the task appears, approve it:

```powershell
$localApprovalTask = $localApprovalInbox.items | Select-Object -First 1
$localApprovalDecision = @{ command_id = "approve-demo-1"; expected_revision = $localApprovalTask.revision; decision = "approve" } | ConvertTo-Json
Invoke-RestMethod "$localDemoBase/tasks/$($localApprovalTask.task_id)/decisions" -Method Post -Headers $localDemoHeaders -ContentType "application/json" -Body $localApprovalDecision
Invoke-RestMethod "$localDemoBase/projects/welcome-approval/executions/$($localApprovalRun.execution_id)" -Headers $localDemoHeaders
```

The background dispatcher resumes the workflow; query status again until it reports `completed`. Repeating the exact decision or start request is retry-safe. Use a new start key for another run; create/publish/initial activation commands above assume the sample project does not already exist. A pending approval survives graceful stop and restart with the same directory and runtime settings.

This profile resolves only synthetic user `22222222-2222-4222-8222-222222222222`; groups and unknown users fail closed. No browser inbox, live Entra adapter or form-binding UI is added. Task forms still require separate explicit providers and bindings. See [ADR 0024](decisions/0024-local-managed-approvals.md).

## Managed approval forms

With `enable-tasks` already configured, the local profile also supplies field access for the synthetic user. Publish the separate [form project](../examples/local-approval-form-project.json) using the same create/release/activation sequence above, substituting project ID `welcome-approval-form`, workflow ID `approval-form-demo` and the new JSON file. Its `human_task.form` contains a full immutable `definition` and literal `initial_values`.

Start that workflow with a new key, then query its inbox as above. The task first appears at revision 2 because creation and form binding commit together. It cannot be approved until the form is submitted successfully. After setting `$localFormTask` to the returned task, preview and submit it:

```powershell
$localFormPreview = Invoke-RestMethod "$localDemoBase/tasks/$($localFormTask.task_id)/form" -Headers $localDemoHeaders
$localFormPreview
$localFormBody = @{ expected_revision = $localFormPreview.revision; values = @{ employee = "Ada" } } | ConvertTo-Json
$localFormSubmitted = Invoke-RestMethod "$localDemoBase/tasks/$($localFormTask.task_id)/form" -Method Post -Headers $localDemoHeaders -ContentType "application/json" -Body $localFormBody
$localFormApproval = @{ command_id = "approve-form-1"; expected_revision = $localFormSubmitted.revision; decision = "approve" } | ConvertTo-Json
Invoke-RestMethod "$localDemoBase/tasks/$($localFormTask.task_id)/decisions" -Method Post -Headers $localDemoHeaders -ContentType "application/json" -Body $localFormApproval
```

The required `employee` field must be nonempty. Initial `department` is `Engineering`; `reference` is read-only, and the initial `token` value is write-only and omitted from previews. Invalid submissions leave the revision unchanged. Forms become read-only after the first vote, and rejection remains available without form submission. Existing runs retain the same form snapshot and submitted values across source edits and launcher restarts. Submissions are stored with the task; returning form values to workflow variables is future work. See [ADR 0025](decisions/0025-managed-approval-forms.md).

## Initialize forms from workflow input

Publish the [input-binding project](../examples/local-approval-input-project.json) using the earlier create/release/activation sequence with project ID `welcome-approval-input`. Its workflow `approval-input-demo` selects `/employee/name` and `/department` from required input properties. Start it with:

```powershell
$localInputStart = @{ workflow_id = "approval-input-demo"; idempotency_key = "input-form-run-1"; input = @{ employee = @{ name = "Ada" }; department = "Engineering" } } | ConvertTo-Json -Depth 10
$localInputRun = Invoke-RestMethod "$localDemoBase/projects/welcome-approval-input/executions" -Method Post -Headers $localDemoHeaders -ContentType "application/json" -Body $localInputStart
Invoke-RestMethod "$localDemoBase/tasks?run_id=$($localInputRun.execution_id)" -Headers $localDemoHeaders
```

The form preview contains the selected values once its task appears. Use the same preview/submission/decision sequence as above. An empty `values` object can explicitly validate already-valid initial values; prepopulation alone does not unlock approval. A new start key with different input creates a separate snapshot. Reusing a key with changed input conflicts. Draft edits and restart do not alter existing task values.

Selectors must occupy an entire initial field, use `schema_version: "0.1"`, `source: "input"` and a strict JSON Pointer to required object properties. Optional fields, array traversal, step outputs and expressions are unsupported. Referenced input types must match the form field; invalid runtime values fail before execution is accepted. Existing field permissions and write-only redaction still apply. General activity mappings and workflow output bindings remain future work. See [ADR 0026](decisions/0026-form-input-bindings.md).

Local access is Dev-only. Existing repository provisioning also records UAT/Prod placements, but synthetic credentials receive no grants there. Promote into UAT and the Hosted Dev **Prod** support surface therefore need explicit grants in `identity.db` (`business_author` on UAT; `production_support` on Prod) — see [React Promote evidence](../specs/001-nexus-flow-designer/implementation-react-package-promote.md) and [React Prod support evidence](../specs/001-nexus-flow-designer/implementation-react-prod-support.md). Custom Python execution is explicitly unavailable and cannot be enabled by publishing a bundle in this profile. The initial catalog is empty; the welcome workflow uses interpreter builtins. Windows file access follows workstation ACLs; Unix key creation requests mode 0600. This is a trusted-workstation demo, not hardened production key management or network deployment.

Checks:

```sh
uv run pytest nexusflow/tests/local
uv run pytest -m integration nexusflow/tests/runtime
```

Default tests use isolated local fixtures and do not start servers. The marked real-socket test invokes init/token/serve/stop in subprocesses, checks authentication/exclusive ownership, executes a workflow, restarts with the same disk state, and verifies original token/project/activation/execution continuity. It requires an installed Temporal CLI; existing proof tests retain their separate SDK test-server fallback behavior. See [ADR 0013](decisions/0013-local-launcher.md).

## Project revision history

Using the signed headers and scoped API base from the walkthrough above, request `GET /projects/{project_id}/history?limit=10`. Pass the returned `next_before_revision` as `before_revision` for the next page. Compare using `GET /projects/{project_id}/compare?before_revision=1&after_revision=2`; add `include_layout=true` to include canvas positions.

To restore in Dev, send `POST /projects/{project_id}/restore` with `{"source_revision":1,"expected_revision":2,"summary":"Restore reviewed draft"}`. Substitute the current head for expected_revision. The response is a new revision; publication and activation remain explicit separate operations. A 409 means reload the head, including after an ambiguous retry. These operations are available through the API; React controls are not implemented yet.


## Enable Dev debugging

Stop the launcher, then enable the optional debugger under its installation lock:

```sh
uv run nexusflow-local enable-debugger
uv run nexusflow-local serve
```

Use the same `--state-dir` and ports throughout. Enabling creates an installation-bound `debugger.json` and `debug-sessions.db`; it does not add grants or change keys, projects, activation or normal runs. Existing installations remain disabled until explicitly enabled. The current synthetic Dev author can use debug.execute; re-enabling does not restore revoked access.

With the token/headers/base above, debug the seeded timer workflow without activating a new version:

```powershell
$localDebugBody = @{ operation_id = "welcome-debug-001"; source_revision = 1; workflow_id = "welcome"; configuration_revision = "local-v1"; input = @{}; breakpoints = @("wait"); mode = "real" } | ConvertTo-Json
$localDebugSession = Invoke-RestMethod "$localDemoBase/projects/welcome/debug-sessions" -Method Post -Headers $localDemoHeaders -ContentType "application/json" -Body $localDebugBody
$localDebugStatus = Invoke-RestMethod "$localDemoBase/projects/welcome/debug-sessions/$($localDebugSession.session_id)" -Headers $localDemoHeaders
$localDebugStatus.snapshot
```

Query until the snapshot is `paused` before sending a command. Use its actual node and revision:

```powershell
$localDebugStep = @{ command_id = "welcome-step-001"; node_id = $localDebugStatus.snapshot.node_id; action = "step_over"; expected_revision = $localDebugStatus.snapshot.revision } | ConvertTo-Json
Invoke-RestMethod "$localDemoBase/projects/welcome/debug-sessions/$($localDebugSession.session_id)/commands" -Method Post -Headers $localDemoHeaders -ContentType "application/json" -Body $localDebugStep
```

The one-second timer remains a real wait; stepping does not skip it. Query again for completion. Repeat the same create/command request to recover its original session/receipt; changed content under a reused ID conflicts. Use a new operation ID for a new debug run.

You can stop while paused, restart with the same state/ports and query the same session before continuing. Preserve `debugger.json`, `debug-sessions.db`, `dispatch.db`, `temporal.db` and the rest of the directory together. Missing enabled state, orphan databases or a mismatched profile fail before startup rather than recreating history. Profiles and payloads are not credentials to bypass permission checks.

After `enable-debugger`, the Hosted Dev UI **Debugger** nav surface (`serve --ui`) can start/reconnect sessions, step/continue/cancel at paused boundaries, replace breakpoints, and inspect redacted inputs/outputs. Parallel frontier selection, streaming events and Entra acceptance remain open. Real mode is explicit and can have normal Dev side effects. See [session API walkthrough](designer-debug-sessions.md), [React evidence](../specs/001-nexus-flow-designer/implementation-react-debugger.md) and [ADR 0037](decisions/0037-local-debugger.md).

The enabled debugger supports [redacted frozen input inspection](debug-input-inspection.md). The [sample project](../examples/local-debug-input-project.json) marks a public field and keeps protected/unclassified fields hidden; inspect a created session without publication or activation.

After reconnecting, [list your saved debug sessions](debug-session-discovery.md) through `GET /projects/welcome/debug-sessions` with the same signed Dev headers. Select an ID to resume status or controls after restart.

## Enable Dev mock fixture administration

Stop the launcher, run `uv run nexusflow-local enable-mock-fixtures --state-dir .nexusflow-local`, then restart `serve` with the same state directory. This explicitly installs the synthetic demo user's Dev `organization_administrator` grant and opens persistent fixture storage for the existing signed PUT/GET/discovery APIs. The role includes broader local administrator rights; UAT/Prod and worker permissions are not granted. Re-enablement/startup do not restore revoked access. Default initialization stays disabled. See the [local fixture guide](local-mock-fixtures.md) for recovery and lifecycle limits. This enables administration only, not HTTP mock workflow dispatch or executable publication.
