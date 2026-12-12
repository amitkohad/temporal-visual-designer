# Initial application API

The ASGI application factory is `nexusflow.apps.api.create_app`. It requires an `ApiBackend` containing explicitly configured providers; no default credentials, environments or fake workers are installed. Provider lifecycle remains the caller's responsibility. See [ADR 0012](decisions/0012-application-api.md).

For the business-user Dev closed loop (template → revise → publish → activate →
start → task decision), React lanes share the frozen subset and file ownership
in [MVP Dev-loop contracts](mvp-dev-loop.md). That document does not replace
this API guide; it selects the MVP routes and client rules above existing
contracts.

To host it, supply a Python module (for example `your_host.py`) which constructs the configured backend and assigns `app = create_app(backend)`, then run:

```sh
uv run uvicorn your_host:app --host 127.0.0.1 --port 8000
```

`your_host.py` is a host composition example, not a supplied default production module. For an immediately runnable local-demo API and real worker, use the [local launcher guide](local-development.md). Do not run `--factory nexusflow.apps.api:create_app` without providing its required backend. Tests below also provide an isolated application harness.

`ApiBackend` requires:

- `IdentityService` with trusted repository, signing-key provider and applicable directory/group provider.
- Project, catalog, intake, activation and start repositories.
- Explicit destination worker capabilities and immutable configuration compatibility providers.
- A `RuntimeGateway`; `TemporalRuntimeGateway` takes an async, server-owned client provider and a permanent SQLite dispatch journal. Client namespace must match trusted registry placement.

All routes below are relative to `/api/v1/organizations/{organization_id}/environments/{environment_id}` and require `Authorization: Bearer <access-token>`. IDs follow the shared identifier contract. Browser API requests cannot supply role grants or Temporal destinations.

| Method | Path | Operation |
|---|---|---|
| GET | `/tasks?status=pending&run_id=run-1&limit=50&offset=0` | List snapshot-assigned tasks (status/run filters optional) |
| GET | `/tasks/{id}` | Read an eligible task |
| GET | `/tasks/{id}/audit` | Read eligible task audit |
| GET | `/tasks/{id}/form` | Preview a pinned form with permitted fields and values |
| POST | `/tasks/{id}/form` | Validate and persist form values using the task revision |
| POST | `/tasks/{id}/decisions` | Approve/reject with command ID and expected revision |
| POST | `/tasks/{id}/delegations` | Transfer an eligible uncast vote to a resolved user |
| POST | `/tasks/{id}/reassignments` | Replace or refresh pending assignments before voting (scoped admin) |
| GET | `/context` | Verify access to the selected scope |
| GET | `/schema` | Retrieve authenticated OpenAPI |
| GET | `/projects?limit=50&offset=0` | List scoped project metadata |
| GET | `/project-templates` | List built-in business-process template metadata |
| GET | `/project-templates/{id}` | Read template version, assignment slots and input schema |
| POST | `/project-templates/{id}/projects` | Create an independently editable Dev project draft |
| POST | `/projects` | Create a Dev project |
| GET | `/projects/{id}?revision=1` | Read current or selected immutable revision |
| GET | `/projects/{id}/history?limit=50&before_revision=10` | Page revision metadata, newest first |
| GET | `/projects/{id}/compare?before_revision=1&after_revision=2&include_layout=false` | Bounded structural comparison |
| POST | `/projects/{id}/restore` | Append a historical snapshot as a new Dev revision |
| PUT | `/projects/{id}` | Save with expected-revision concurrency |
| POST | `/projects/{id}/validation` | Validate authoring content without saving |
| POST | `/projects/{id}/releases` | Publish a whole-project immutable release |
| GET | `/projects/{id}/releases/{release_id}/package` | Download a portable whole-project release ZIP |
| POST | `/packages/validation` | Inspect a package without saving or activating it |
| POST | `/package-transfers` | Secure source→target package handoff (stages target; never activates) |
| GET | `/package-transfers/{operation_id}` | Read a secure-transfer receipt from the source environment |
| PUT | `/package-imports/{operation_id}` | Persist an inspected package as an immutable staged import |
| GET | `/package-imports?limit=50&before_revision=10` | Page staged-import metadata, newest first |
| GET | `/package-imports/{operation_id}` | Read a staged-import receipt |
| GET | `/package-imports/{operation_id}/manifest` | Read the staged package manifest |
| GET | `/package-imports/{operation_id}/archive` | Download the first accepted archive |
| GET | `/activities?query=&limit=50&offset=0` | Search readable published catalog metadata |
| POST | `/activity-imports` | Import a private Python source ZIP, returning metadata |
| GET | `/activity-imports/{digest}` | Read authorized private import metadata |
| GET | `/activity-imports/{digest}/archive` | Download the original private import ZIP |
| POST | `/activities/publish` | Publish a validated import after capability approval |
| POST | `/activities/resolve` | Read lifecycle metadata for a complete pinned activity reference |
| POST | `/activities/transitions` | Deprecate or withdraw with expected-generation concurrency |
| GET | `/projects/{id}/activation` | Read current project activation summary |
| GET | `/projects/{id}/activations?limit=50&before_revision=10` | Page successful deployment summaries, newest first |
| GET | `/projects/{id}/activations/{operation_id}` | Read one immutable deployment summary and optional evidence |
| PUT | `/projects/{id}/activations/{operation_id}/attachments/{attachment_id}` | Upload an optional immutable evidence file |
| GET | `/projects/{id}/activations/{operation_id}/attachments` | List private file metadata |
| GET | `/projects/{id}/activations/{operation_id}/attachments/{attachment_id}` | Download verified opaque evidence bytes |
| POST | `/projects/{id}/activation` | Activate or roll back using `ActivationRequest` |
| POST | `/projects/{id}/executions` | Start an active workflow with an idempotency key |
| GET | `/projects/{id}/executions/{execution}` | Read scoped safe proof-runtime status |

`GET /health` is public process liveness. It does not check dependencies. Swagger UI is not exposed. CORS and browser login are not configured by this factory.

Create accepts `project_id`, `name` and a project `content` object. Save accepts `expected_revision`, `summary` and `content`. Validation accepts only `content`. Publish accepts `source_revision` and `idempotency_key`. Activation accepts the existing strict activation/rollback request and requires its project ID to match the path. Start accepts `workflow_id`, `idempotency_key`, optional `input` object and optional `source` (`manual`/`api`). Typed request/response definitions are in OpenAPI and `api_models.py`.

Create/publish return 201; accepted starts return 202 with execution/release/configuration identifiers, not business payloads. Activation receipts are summaries. Repeating an identical start or activation request retains domain idempotency; 201/202 describe the operation contract and do not imply another release/run was created. Persist the same idempotency key when retrying after an unavailable response. Known pending execution IDs can return `dispatch_pending`; no administrative recovery endpoint is implemented.

Errors return `schema_version`, `request_id`, `code`, `message`. `X-Request-ID` matches the server-generated correlation; responses use `Cache-Control: no-store`. Authentication errors return 401 and a bearer challenge; missing permission 403; scoped missing resources 404; stale/conflicting requests 409; invalid fields/content 422; unavailable providers 503. The request limit is 6 MB by default and returns 413; unsupported encoded bodies return 415. Unexpected exceptions return sanitized 500 responses. No validation response echoes submitted secrets/tokens.

Tests:

```sh
uv run pytest nexusflow/tests/api
uv run pytest -m integration nexusflow/tests/runtime
```

Target release/artifact materialization, archive streams, remaining form API integrations, browser inbox/debug controls, live identity adapters and React UI remain separate work. Existing backend methods do not imply those routes exist. The run-status route is a safe summary and deliberately does not expose activity inputs/outputs.

Human-task routes require explicit `ApiBackend.tasks_database` configuration, a scoped `task_participant` grant and the verified user object ID in the pinned eligible set. The optional provider defaults to unavailable; the local launcher enables it only after the explicit `enable-tasks` command (see [local walkthrough](local-development.md#enable-managed-approvals)). Inbox responses contain `items` and `next_offset`; limit is 1–100 and offset 0–10000. Ordering is creation time then task ID; offset pages reflect current state. Decision bodies contain only `command_id`, `expected_revision` and `decision` (`approve`/`reject`). Creation and outbox delivery are internal operations without HTTP routes. See [ADR 0015](decisions/0015-human-task-api.md).

Reassignment requires scoped `task.reassign` permission (organization administrators) and explicit `ApiBackend.task_assignments` provider configuration. Send `command_id`, `expected_revision`, `user_ids` and/or `group_ids` as JSON arrays. A new command resolves a fresh complete snapshot and increments the task revision, even when refreshing unchanged declarations. Reassignment is restricted to pending tasks with no votes, bounded to 100 changes; exact retries return historical receipts without directory resolution. Former eligible users immediately lose inbox/read/decision access. Creation inputs remain immutable; assignment history and audit expose before/after snapshots to authorized readers. Missing/failed resolvers return sanitized 503 responses. Administrative reassignment does not rewrite cast votes; participant delegation uses the separate endpoint below. See [ADR 0016](decisions/0016-task-reassignment.md).

Task forms require explicit `ApiBackend.task_fields` configuration and a pre-bound internal form snapshot. GET returns the existing `FormView` structure: task `revision`, permitted `fields` metadata and filtered `values_json`. Write-only values are omitted. POST accepts only `expected_revision` and a `values` object, returning the new task `revision`. The server validates merged values and rechecks field policy at commit. Form binding and values are separate from ordinary task views/audits; binding has no HTTP route. Approval is blocked until a bound form has a successful submission; rejection remains allowed. Form edits stop after the first vote. Submissions have revision-conflict semantics: after a lost response, reload instead of assuming an idempotent command receipt. These endpoints retain safe generic error envelopes; richer field-error presentation and React rendering remain future UI work. See [ADR 0017](decisions/0017-task-forms.md).

Sequential approval tasks expose `stage_assignments` and zero-based `stage_index` in task views. Only current-stage approvers can read, list or submit new decisions. The existing decision endpoint atomically advances to the next stage, retaining `pending` status until final approval; a rejection terminates immediately. Decision records and stage-transition audits carry stage IDs. The same user may vote in multiple stages with different command IDs. A prior-stage actor with fresh `task.respond` permission can retry their own exact accepted command for its historical response, but cannot read current task state or submit a new vote unless currently eligible. One pinned form is shared and becomes read-only after the first vote. See [ADR 0019](decisions/0019-sequential-approvals.md).

Delegation accepts only `command_id`, `expected_revision` and `delegate_id`. It requires current assignment eligibility, fresh `task.respond` authorization and explicit `ApiBackend.task_assignments` resolution. Targets must be different, unassigned current-stage users; no role or membership is granted. Other votes remain unchanged. Sequential tasks update only the active stage; target users still need independent scope permissions. Delegators lose current read/form/vote access but can retry their own exact accepted command for a historical response while freshly authorized. Delegation and admin reassignment share a 100-change limit. The existing form freeze and stale-reminder cancellation rules still apply. See [ADR 0020](decisions/0020-task-delegation.md).

Project history requires fresh `project.read` permission and returns metadata only: `project_id`, `revisions` (revision, parent_revision, summary, author_id, created_at) and `next_before_revision`. Limit defaults to 50 (1–100). The positive signed-int64 cursor is exclusive; concurrent saves do not shift older pages. Read/compare revision numbers have the same int64 bounds.

Comparison requires two revision numbers and defaults to excluding top-level layout. Changes contain JSON Pointer `path`, `before_json` and `after_json`: absent values are null, while an existing JSON null is the string `"null"`. Arrays are compared atomically. Responses stop at 1,000 changes or 262,144 UTF-8 bytes of encoded change objects and return sanitized 422 without partial results when exceeded.

Restore accepts only `source_revision`, `expected_revision` and a nonblank `summary` (at most 1,000 characters). It requires fresh Dev `project.write`, appends a new revision and returns 201. It preserves history, release snapshots, activation and running executions. It does not publish or activate. Stale or duplicate retries return 409; after a lost response, reload the head before retrying. See [ADR 0027](decisions/0027-project-history-api.md).

Activity administration uses the existing scoped `activity_publisher` role; no new grants are implied. Import, private metadata and archive download require fresh `activity.import`. Publication and lifecycle transitions require `activity.publish`; pinned catalog lookup requires `activity.read`. The local demo profile does not grant publisher rights by default.

Import sends raw ZIP bytes with `Content-Type: application/zip`, without multipart or base64. The response is 201 with `digest`, normalized `manifest`, `state` (`validated`), `author_id` and `created_at`. Validation never executes or installs Python. The default HTTP body ceiling is 6,000,000 bytes, below the domain archive maximum of 8 MiB; hosts must account for both limits. Encoded bodies and unsupported media types return 415, oversized HTTP bodies 413, invalid archives 422. Metadata/download responses are private and never expose another scope's artifacts. Archive download returns the first accepted original bytes, `application/zip`, fixed attachment filename `activity-bundle.zip`, and `Cache-Control: no-store`.

Publish accepts only `{"artifact_digest":"sha256:..."}` and returns 201 with the existing `CatalogEntry` structure. It requires an explicitly configured compatible worker-capability provider; metadata validation alone does not establish worker execution. Candidates remain absent from the palette until publication. Resolve accepts an `ActivityRef` object (`activity_id`, `version`, `artifact_digest`) and returns catalog metadata including lifecycle state, even for withdrawn versions. This inspection route uses `CatalogService.get`; the domain new-use resolver retains its withdrawal checks.

Transitions accept only `reference` (a complete `ActivityRef`), `target` (`deprecated` or `withdrawn`) and positive signed-int64 `expected_generation`. They return the updated catalog entry. Wrong generations for a new transition return 409; backward transitions return 422. Repeating a transition whose target is already the current state returns the existing entry without adding audit events, as specified by the domain contract. All retries require fresh permission. Identical logical imports retain the original archive/actor, and repeated publication retains the original catalog entry. There are no source execution, deletion, arbitrary retention or published-package export endpoints in this increment. See [ADR 0028](decisions/0028-activity-admin-api.md).

Template metadata requires fresh `project.read`. Creation requires fresh `project.write` and Dev, accepts only `project_id`, `name` and `assignments`, and returns the ordinary project revision with 201. Assignments must match every declared slot exactly; each accepts `rule` (`any_one` or `all_approvers`), `user_ids` and `group_ids`, with at least one principal. No roles or memberships are granted. The built-ins `employee-onboarding` and `purchase-requisition` create fixed approval sequences with pinned read-only request context and required form confirmation. Creation does not publish, activate or execute. A duplicate project ID returns 409; reload after an ambiguous response. See the [template walkthrough](business-process-templates.md) and [ADR 0029](decisions/0029-business-process-templates.md). React template selection, custom descriptor-backed templates, conditional routing and external business actions remain separate work.

Activation/rollback bodies may include optional `evidence`, for example `{"change_request_number":"CHG-1042","notes":"Offline approval recorded"}`. Both text fields are optional/nullable; supplied strings must be nonblank and are bounded to 128 and 2,000 characters respectively. Evidence is stored with the successful operation and returned with its receipt, current activation and historical summary. Omitted/null evidence preserves legacy request fingerprints and response shapes. A supplied empty object is permitted and differs from absent evidence for retry identity. Changing evidence while reusing an operation ID returns 409; historical evidence cannot be edited through these routes. Evidence is never required for authorized Prod activation and is not checked against an external change system.

Activation/rollback bodies may also include optional `binding_revision_id` naming an existing target-scoped BindingRevision ([ADR 0081](decisions/0081-activation-binding-revision-pin.md)). When present, readiness requires a configured binding store and a successful get before the pointer commits; missing revisions fail closed without writing the pointer. Omitted/null pins preserve legacy fingerprints and response shapes. A changed pin under the same `operation_id` returns 409. Receipts, current activation and history summaries surface the pin when stored. Starts copy the pin into `ReleaseBinding` / start journals and re-check existence at resolve time ([ADR 0083](decisions/0083-start-plan-binding-revision-pin.md)); `ExecutionAccepted` surfaces the pin when set.

Deployment-history and operation-detail reads require fresh scoped `run.read`. History returns `project_id`, `items` and `next_before_revision`; each item contains operation/release identifiers, activation revision, action, previous release, runtime/configuration revision, checksum, actor, timestamp and optional evidence. It contains no project snapshots or workflow inputs/outputs. Limit is 1–100 (default 50); `before_revision` is an exclusive positive signed-int64 cursor. Concurrent deployments do not shift older pages. No successful operations yields an empty history even for a missing project in that scope; a missing operation returns 404. Failed attempts remain in the existing internal audit store and are excluded from this successful-operation history. See [deployment traceability](deployment-traceability.md) and [ADR 0030](decisions/0030-deployment-traceability.md). Admin UI remains separate work.

Deployment attachments are separate optional uploads after a successful operation. PUT requires fresh `package.activate`, raw `application/octet-stream` bytes and an optional `display_name` query label (default `Approval evidence`, nonblank printable text up to 128 characters). Files must contain 1–2,097,152 bytes; each operation permits 10 files. The global 6,000,000-byte transport buffer ceiling remains unchanged. Responses are 201 metadata (`attachment_id`, `display_name`, `checksum`, `size`, `actor_id`, `created_at`); exact same-ID/bytes/label retries retain the original metadata even at quota, changed uploads return 409, oversized bytes 413, unsupported media 415, and invalid empty bodies 422. Missing successful operations return 404. Uploads do not change activation receipts, release checksums or execution plans.

List/download require fresh scoped `run.read`. Listing returns a bounded metadata array without blobs. Download verifies size/SHA-256 and returns bytes as `application/octet-stream` with fixed attachment filename `deployment-evidence.bin`, `X-Content-Type-Options: nosniff`, no-store and correlation headers. Corrupt/unavailable storage returns sanitized 503. No files are rendered, extracted or executed, and no delete/edit or range/stream endpoint is provided. See the [file walkthrough](deployment-attachments.md) and [ADR 0031](decisions/0031-deployment-attachments.md). Production attachment providers and scanning policy remain separate work.

Project-package export requires fresh `package.export` and a selected published release. It returns a private `application/zip` attachment named `nexus-flow-project.zip`, with `X-Package-Digest`, nosniff and no-store headers. Export includes full authored project resources and exact pinned published Python bundles; subsequent draft edits do not change the package. Missing/withdrawn unavailable artifacts fail the whole export. No caller-supplied retention reference is accepted.

Package validation requires fresh `package.import`, raw `application/zip` bytes and a matching organization declaration. It returns `PackageManifest` metadata, not project/source bytes, and performs no storage, activation or runtime writes. Success establishes bounded format/integrity and baseline project/source validation, not executable trust, signature provenance or target readiness. Default codec limits are 16 MiB archive, 32 MiB outer expansion, 8 MiB per indexed file, 4,000,000 project bytes, 256 KiB manifest, 100 activities and 32 MiB aggregate nested source files. The existing 6,000,000-byte HTTP request ceiling still applies to validation uploads. See [project packages](project-packages.md) and [ADR 0032](decisions/0032-project-package-export.md). Target release materialization, configuration binding and Admin UI remain separate work.

Secure package transfer (`POST /package-transfers` on the **source** environment) replaces the manual download→upload hop (ADR 0082). The body is `operation_id`, `project_id`, `release_id`, `package_digest`, `source_revision`, `target_operation_id`, and `target_environment_id`. The host authorizes fresh `package.export` on the source and fresh `package.import` on the target (same organization, distinct environments). The operation exports the published source release, stages it into the target import store under `target_operation_id`, and returns a receipt with `state=staged`. It never materializes or activates. Exact retries preserve the first receipt; changed identities under the same transfer `operation_id` return 409. `GET /package-transfers/{operation_id}` reads the receipt under source `package.export`. Configure `ApiBackend.package_transfers` (local-demo `package-transfers.db`); missing providers return sanitized 503 after authorization. See [ADR 0082](decisions/0082-secure-package-transfer.md) and [evidence](../specs/001-nexus-flow-designer/implementation-secure-package-transfer.md).

Package staging routes require fresh scoped `package.import` for both uploads and reads. PUT accepts raw `application/zip`, performs the same structural/same-organization inspection, and stores the first archive atomically with a `staged` receipt. Metadata fields are `operation_id`, scope-local `revision`, source `project_id`, `release_id`, `source_revision`, `package_digest`, uploader `actor_id`, `created_at` and `state`. An operation ID identifies the logical package digest: exact/repacked retries preserve the original receipt/uploader/archive, changed digests return 409. Default quota is 100 imports per scope; exact retries succeed even at quota. No project, catalog, release or activation is created.

History returns `items` and `next_before_revision`, ordered newest first with an exclusive positive signed-int64 cursor; limit is 1–100. Listing selects no archives/manifests. Detail and manifest reads return typed private metadata; archive download verifies stored integrity and supplies no-store/nosniff, a fixed `nexus-flow-project.zip` attachment and `X-Package-Digest`. Missing records return 404, corrupt/unavailable storage sanitized 503. Generic hosts must explicitly configure `ApiBackend.package_imports`; unavailable storage is reported only after authorization. The local demo manages additive persistent `package-imports.db` without reinitialization. See [staging walkthrough](package-import-staging.md) and [ADR 0033](decisions/0033-project-package-intake.md). Staging is not an executable-trust or target-readiness approval.


## Staged package materialization

`POST /package-imports/{import_operation_id}/materializations` accepts a strict JSON request with `operation_id`, `expected_project_revision`, `configuration_revision` and optional `runtime_version` (`proof.v1`). It requires fresh scoped `package.import` and returns 201 with an immutable materialization receipt. `GET /package-imports/{import_operation_id}/materializations/{operation_id}` reads that receipt under the same permission. A stage/request mismatch conflicts; the receipt identifies both original source and newly created destination releases/revisions.

The destination catalog must already contain exact approved artifacts. Project integrity, configuration and worker/runtime readiness are checked before the atomic target project revision/release/receipt transaction. The operation does not activate, publish source artifacts or change the immutable staged receipt. Zero expected project revision requires an absent target project; conflicts return 409. Committed exact retries return original receipts before mutable stage/readiness reads. Missing operations return 404; unavailable providers return sanitized 503. See [walkthrough](package-materialization.md) and [ADR 0034](decisions/0034-package-materialization.md).


## Destination configuration revisions

Explicit hosts can configure `SQLiteConfigurationRepository` as `ApiBackend.configurations` to supply persistent configuration compatibility and administration. All configuration administration routes require fresh scoped `connection.manage`; unsupported providers report sanitized 503 after permission checks.

- `PUT /projects/{project_id}/configurations/{configuration_revision}`: strict body `{"values": {...}}`, 201 metadata receipt. An absent project is allowed for pre-import preparation. Exact canonical-value retries retain original actor/time; changed values under the same revision return 409.
- `GET /projects/{project_id}/configurations/{configuration_revision}`: metadata only, 404 if absent.
- `GET /projects/{project_id}/configurations?limit=50&before_revision=100`: metadata-only descending history, limit 1–100, exclusive sequence cursor through `next_before_revision`.

Receipt fields are `project_id`, `configuration_revision`, project-local `revision`, `values_digest`, `actor_id` and `created_at`. Responses never include stored values. Values are non-secret configuration objects, limited to 32 KiB, depth 16 and 1,000 aggregate container entries. The default scoped-project quota is 1,000 revisions. Configuration writes never activate or modify projects. The provider validates the actual immutable values against local release schemas during materialization/activation, rejects reference-dependent schemas, and keeps configuration outside packages. See [walkthrough](destination-configurations.md) and [ADR 0035](decisions/0035-destination-configurations.md).


## Environment binding revisions

Explicit hosts can configure `SQLiteBindingRepository` as `ApiBackend.bindings` for persistent BindingRevision administration (ADR 0080 / C05). All binding administration routes require fresh scoped `connection.manage`; unsupported providers report sanitized 503 after permission checks. BindingRevision is orthogonal to destination configuration snapshots: configurations hold non-secret JSON; bindings map connection declarations and opaque `secret_reference` labels only.

- `PUT /projects/{project_id}/bindings/{binding_revision}`: strict body `{"connections":[{...}]}`, 201 metadata receipt. An absent project is allowed for pre-import preparation. Exact canonical retries retain original actor/time; changed mappings under the same revision return 409.
- `GET /projects/{project_id}/bindings/{binding_revision}`: metadata only, 404 if absent.
- `GET /projects/{project_id}/bindings?limit=50&before_revision=100`: metadata-only descending history, limit 1–100, exclusive sequence cursor through `next_before_revision`.

Receipt fields are `project_id`, `binding_revision`, project-local `revision`, `bindings_digest`, `actor_id` and `created_at`. Responses never include connection mapping payloads or secret values. Encoded payload limit is 32 KiB; default scoped-project quota is 1,000 revisions. Binding writes never activate or modify projects. Activation always pins `configuration_revision` and may optionally pin `binding_revision_id` when activating (see activation section above). See [walkthrough](environment-bindings.md), [ADR 0080](decisions/0080-package-trust-bindings.md) and [ADR 0081](decisions/0081-activation-binding-revision-pin.md).


## Dev debugger sessions

Generic hosts explicitly configure both `ApiBackend.debug_sessions` and `debug_runtime`. Fresh `debug.execute`, an explicit Dev-only guard and session ownership govern every operation; permission checks precede provider availability. The standalone local demo supplies these providers after the explicit [enable-debugger command](local-development.md#enable-dev-debugging).

- `POST /projects/{project_id}/debug-sessions`: strict `operation_id`, `source_revision`, `workflow_id`, `configuration_revision`, optional `input`/`breakpoints`, and required `mode: "real"`; 202 session metadata. No activation is needed or changed. Exact retries reuse the frozen plan/execution; changed requests conflict.
- `GET /projects/{project_id}/debug-sessions/{session_id}`: session metadata and payload-free runtime snapshot, targeting the saved exact run.
- `GET /projects/{project_id}/debug-sessions/{session_id}/reconnect`: one atomic metadata baseline containing `session_id`, `snapshot`, active `breakpoints`, event earliest/latest sequence and `next_after == latest_sequence`. Render it and resume `/events` after that cursor; repeat after retention gaps. No query parameters accepted. Metadata cap is 32 KiB; event/value caps are unchanged. See [reconnect guide](debug-reconnect.md).
- `GET /projects/{project_id}/debug-sessions/{session_id}/events?after=0&limit=25`: metadata-only ordered replay page with exclusive sequence cursor, latest-256 retention and gap indication. Each event has sequence/kind/node/state/revision only. Duplicate/unknown query parameters and invalid cursors are rejected. Reconcile current status after a gap; use the [atomic reconnect baseline](debug-reconnect.md) before resuming events. Browser consumers remain open.
- `GET /projects/{project_id}/debug-sessions/{session_id}/breakpoints`: active sorted breakpoint IDs and runtime revision, under fresh owner/Dev authorization and exact-run binding.
- `POST /projects/{project_id}/debug-sessions/{session_id}/breakpoints`: replace the entire set while paused using `command_id`, current `node_id`, `expected_revision` and unique `breakpoints` (at most 100; empty clears). Returns a durable command receipt without releasing the current gate. Shares command IDs/revisions/quotas with step/continue/cancel; see [breakpoint controls](debug-breakpoints.md).
- `GET /projects/{project_id}/debug-sessions/{session_id}/steps/{node_id}/input`: bounded projection of a frozen activity literal mapping, using its exact pinned input schema. Returns node/activity/source identity, `values`, `redacted_paths` and `truncated`. No runtime query or workflow-input merge; works before activity execution and during worker outage after session dispatch acknowledgement. See [step input inspection](debug-step-inputs.md).
- `GET /projects/{project_id}/debug-sessions/{session_id}/steps/{node_id}/output`: completed activity's bounded explicit-public output projection, using its exact pinned manifest schema and saved run. Returns node/activity/source identity, sanitized `values`, `redacted_paths` and `truncated`; never raw output. Incomplete/nonactivity nodes conflict, and missing/inconsistent schema or raw data fail safely. See [output inspection](debug-step-outputs.md).
- `POST /projects/{project_id}/debug-sessions/{session_id}/reruns`: full `DebugStart` body and `DebugSession` response (202). Creates a parent-bound fresh execution for the same workflow with explicit revision/inputs/configuration. The original acknowledged session is unchanged. Exact retries reuse the child; normal-start/other-parent operation adoption conflicts. See [rerun and recovery](debug-rerun.md).
- `POST /projects/{project_id}/debug-sessions/{session_id}/commands`: `command_id`, `node_id`, `action` (`step_over`/`continue`/`cancel`) and `expected_revision`; durable command receipt. Changed command identity conflicts; exact successful retries preserve the original receipt. `cancel` requires the current paused boundary, timer wait or undecided unmanaged approval wait and requests cancellation of the pinned run after durable acceptance; see [cancellation delivery and retries](debug-session-cancellation.md). Managed human-task waits remain ineligible pending task cleanup support.

A pending dispatch is resumed through the original create request before status/control. The default retained-session quota is 1,000 per scoped project, with up to 1,000 control commands per session. Invalid source/readiness, changed placement, stale controls and quota failures are safe errors. General variables, in-flight/failed attempt outputs, managed-task/active-activity cancellation, expiry, mock connections, parallel stepping and browser controls remain separate work. See [walkthrough](designer-debug-sessions.md) and [ADR 0036](decisions/0036-designer-debug-sessions.md).


## Frozen debug input inspection

`GET /projects/{project_id}/debug-sessions/{session_id}/inputs` requires fresh Dev `debug.execute` and original ownership. It returns session/workflow/source identity, sanitized `values`, bounded `redacted_paths` and `truncated`. It reads frozen input and the digest-verified original schema without querying runtime or changing state.

Only explicitly public (`x-nexusflow-inspect: true`) primitive fields are exposed. Protected flags/password format override public classification. Unknown keys/names, unclassified fields, arrays and unsupported schema compositions/references stay hidden. Limits: 16 KiB entire response, 1,024 JSON bytes per scalar, depth eight/1,000 nodes and 100 redaction paths. Invalid original source returns safe 503; newer drafts cannot widen older sessions. See [guide](debug-input-inspection.md) and [ADR 0038](decisions/0038-debug-input-inspection.md).


## Debug session discovery

`GET /projects/{project_id}/debug-sessions?limit=50&cursor=...` returns typed `items` and `next_cursor` under fresh Dev debug.execute and verified-owner filtering. Limits are 1–100; the strict bounded cursor is tied to scope/project/owner. Ordering is immutable creation time descending plus session ID descending, with an exclusive composite seek. An empty authorized project scope returns an empty page.

Only existing public session metadata is selected; no requests, plans, draft/configuration or runtime reads are performed. Dispatch state is not live workflow state. Malformed/context-mismatched cursors fail safely and provider/corruption errors are sanitized. No schema, permissions or lifecycle changes. See [discovery guide](debug-session-discovery.md) and [ADR 0039](decisions/0039-debug-session-discovery.md).

The existing frozen-input route also supports [homogeneous arrays](debug-array-inspection.md) only when both `x-nexusflow-inspect` and `x-nexusflow-inspect-array` are true. Item classification, protected precedence, indexed redaction and a 100-item-per-array cap supplement the unchanged global limits. Old public-only arrays stay hidden. No request/response schema or persistence changes; see [ADR 0040](decisions/0040-debug-array-inspection.md).


## HTTP connection metadata

Explicit hosts may inject `ConnectionRepository` through `ApiBackend.connections` and own its lifecycle. The default launcher supplies no registry or new administrator grants. Every route requires fresh scoped `connection.manage`; unconfigured authorized hosts return unavailable. Public responses are metadata-only and no-store.

- `PUT /connections/{connection_id}/revisions/{connection_revision}`: immutable HTTP definition (`connector_type: http`, version `1.0.0`, `base_origin`, `allowed_origins`, optional opaque `secret_reference`); returns metadata (201). Exact canonical retries preserve creator/time; changed aliases conflict. Quota conflicts return 409.
- `GET /connections/{connection_id}/revisions/{connection_revision}`: checksum-verified public metadata; no origin or reference values.
- `GET /connections/{connection_id}/revisions?limit=25&before_revision=...`: descending revision history, limits 1–50 and exclusive positive cursor; returns `items` and `next_before_revision`. Duplicate/unknown/non-decimal query parameters are rejected.

Definitions are stored outside project packages and have no active pointer. No DNS lookup, credential resolution or outbound request occurs. This is not an executable HTTP activity or execution-time egress enforcement. See [registry guide](http-connections.md) and [ADR 0049](decisions/0049-http-connection-registry.md).


Worker [HTTP destination preflight](http-destination-preflight.md) is an internal library boundary. It adds no browser execution route and does not change connection metadata APIs, default launcher wiring or workflow execution.

The [pinned HTTPS transport](http-pinned-transport.md) and system IPv4 resolver are
also internal adapters. They add no dispatch route or default worker registration.
Their routing records and raw response data must not be exposed as public API
contracts; a secret-aware execution coordinator and redaction remain required.

The [credential-free attempt coordinator](http-attempt-execution.md) composes
internal providers with fresh authorization before DNS, after DNS and immediately
before writing. It adds no execution route or launcher/Temporal registration;
credential-bearing connections fail before DNS. Raw results remain internal.

[Dev HTTP mocks](dev-http-mocks.md) are a separate explicitly selected internal
adapter. No mock execution or fixture administration API is registered. The live
executor has no fallback to mocks; raw fixtures/results are not public contracts.

The [HTTP JSON descriptor and adapter](http-json-activity.md) are also internal.
They add no API/palette endpoint or executable artifact resolver. Current Python
catalog/project publication must not treat contract metadata as deployable code.

The [opt-in Temporal HTTP mock dispatcher](temporal-http-mocks.md) is an explicit
worker activity, not an API route. It does not change project publication,
activation, default start/launcher behavior or expose live HTTP dispatch.

## Dev HTTP JSON mock fixture administration

Explicit hosts may configure `ApiBackend.mock_fixtures` and `mock_fixture_dev_scopes`. Signed `PUT` (201) and `GET` (200) `/connections/{connection_id}/revisions/{connection_revision}/mock-fixture` require fresh scoped `connection.manage` plus explicitly enabled Dev placement. UAT/Prod are forbidden. PUT accepts bounded method/path/JSON request and status/JSON response fields; both endpoints return identity/digest/size metadata only. Identical retries are idempotent, changed content or quota exhaustion conflicts. Query parameters are unsupported. GET validates private persisted content internally; there is no body download endpoint. Defaults do not enable fixtures or worker execution. See [API guide](http-mock-admin.md) and [ADR 0057](decisions/0057-http-mock-admin.md).

## Dev fixture metadata discovery

Signed `GET /mock-fixtures` uses the same explicit Dev provider and `connection.manage` gate. It accepts `limit` (default 25, maximum 50) and paired `after_connection_id`/`after_connection_revision` cursors; rejects unknown/duplicate query fields; and returns bounded metadata `items` plus paired next-cursor fields. Ordering is lexical, exclusive of the cursor, and continuation is not a frozen snapshot. Listing never materializes private JSON in the application and does not recompute fixture digests; verified exact GET/execution remain required. See [discovery guide](http-mock-listing.md) and [ADR 0058](decisions/0058-http-mock-listing.md).

`GET /projects/{project_id}/executions/{execution_id}/progress` (`run.read`, fresh authorization) returns the payload-free `ExecutionProgress` of a `graph.v1` run (at most 16 KiB; `404` for `proof.v1` runs or unknown runs; `503` when progress is unavailable). Activation accepts `runtime_version` `proof.v1` (default) or `graph.v1`; `graph.v1` activation additionally verifies graph structure, the HTTP JSON capability and the pinned mock fixtures. See the [local walkthrough](local-development.md#enable-the-graphv1-slice).

The synthetic local-demo launcher now supports explicit [fixture administration enablement](local-mock-fixtures.md). `enable-mock-fixtures` creates installation-bound Dev storage and a synthetic administrator grant once; re-enablement/startup do not restore revoked access. Initialization stays disabled, and no mock worker activity or live HTTP execution capability is registered.

Signed fixture administration can prepare pins for an explicitly composed [persistent mock worker](persistent-mock-worker.md). The factory opens existing fixtures read-only and verifies actual Temporal execution through direct compiled plans. This introduces no new API route and does not make the built-in descriptor publishable or startable through default project APIs.

The [email text activity descriptor](email-activity-contracts.md) is offline metadata only. Sending, executable publication and worker registration remain separate work. Optional email connection metadata administration is documented below; existing HTTP APIs retain their shape.

## Email connection metadata

Explicit hosts may inject `ApiBackend.email_connections`. Signed `PUT` (201) and `GET` (200) `/email-connections/{connection_id}/revisions/{connection_revision}` and `GET` history `/email-connections/{connection_id}/revisions` require fresh scoped `connection.manage`. Definitions contain canonical SMTP TLS host/port, sender, exact recipient domains and an optional opaque secret reference; public responses expose metadata only. Exact retries preserve original metadata, changed same-key content/quota exhaustion conflicts, and history uses bounded `limit`/`before_revision`. Unsupported or duplicate query fields are rejected. Unconfigured authorized providers return 503. No connection, secret lookup, runtime start or email delivery occurs. See [guide](email-connections.md) and [ADR 0062](decisions/0062-email-connections.md).

The internal [email preflight planner](email-preflight.md) composes these private definitions with typed messages under fresh worker permission. It adds no HTTP route, sends no email and resolves no secret; connection administrator permission alone cannot authorize it.
