# ADR 0073: `graph.v1` MVP slice contracts

Status: **proposed**. Acceptance by the contract owner is pending and is the only open item of
the freeze tasks RT-T01l, F03-T001c and DB-T01o. Until then every choice below is a proposal
and no lane may depend on it as accepted. This ADR freezes data shapes, vocabularies, routes and
semantics only; it contains no interpreter, validator, dispatcher or UI.

Frozen artifacts: [`nexusflow/contracts/graph.py`](../../nexusflow/contracts/graph.py),
[`web/src/graph-contract.ts`](../../web/src/graph-contract.ts), golden fixtures under
[`nexusflow/tests/fixtures/mvp_slice/`](../../nexusflow/tests/fixtures/mvp_slice/README.md) and the
contract tests in [`nexusflow/tests/graph_contracts/`](../../nexusflow/tests/graph_contracts).
Related: ADR 0022 (managed approvals), 0047/0048 (debug events and reconnect), 0054/0055
(HTTP JSON activity and Temporal mocks).

## Proposed MVP choices

1. **`graph.v1` beside `proof.v1`.** A new plan format and a new Temporal workflow type
   (`NexusFlowGraphV1`) are added. `proof.v1` plans, steps, fingerprints, workflow type and
   `compile_plan` are not modified; contract tests pin their digests and journal fingerprint.
2. **Decision conditions are a closed rule subset with a mandatory default branch.** Ordered
   rules, first match wins, one `default_port`. No expressions, scripting or user functions.
3. **`parallel` is one fork/join pair.** 2-8 branches, join policy `all`, depth 1 (no nesting).
   The first failing branch cancels its siblings and fails the run; there is no compensation.
4. **Debug stepping serializes parallel branches.** Ready gated nodes are stepped one at a time in
   fixed node-id ascending order. True concurrent parallel-frontier debugging (DB-FR-05/DB-A4) is
   deferred.
5. **The HTTP activity is `mock` mode only.** Live HTTP stays on the `proof.v1`/F08 path and is not
   reachable from `graph.v1`.

## 1. Plan format, canonical bytes and digests

Workflow content is unchanged: `WorkflowDefinition` has no new fields, so existing definition
digests do not move. `graph.v1` meaning lives in each node's `input_mapping`:

| Node kind | `input_mapping` model (`contracts/graph.py`) |
|---|---|
| `start`, `end`, `parallel`, `join` | `EmptyNodeInput` (`{}`) |
| `activity` | `HttpNodeInput`; `activity_ref` must equal `HTTP_JSON_ACTIVITY_REF` |
| `decision` | `DecisionConfig` |
| `approval` | `ApprovalNodeInput` (`human_task` mandatory) |

Ports: `start` has output `out`; `activity`/`approval` have `in` and `out`; `decision` has `in` and
one output per rule port plus the default port; `parallel` has `in` and one output per branch;
`join` has one input per branch and output `out`; `end` has `in`. Branch ports are named
`branch_<n>`. Rejected wire kinds (`GRAPH_REJECTED_KINDS`): `loop`, `child_workflow`, `wait`,
`set_data`, `fail`, and any non-empty `error_routes`.

Structure rules (authoring and activation preflight, located with the codes below):

- Exactly one `start`; every node reachable; every path reaches an `end`.
- A decision's outgoing ports are exactly its rule ports plus `default_port`, each connected once.
- A `parallel` pairs with exactly one `join`; join inputs bind 1:1 to fork branch ports. A branch
  body is a linear chain of `activity` or `approval` nodes (at least one). No `decision`, nested
  `parallel` or second `join` inside a branch; the join has exactly the fork's branches.
- `status_code` operands name a built-in HTTP node that dominates the decision; `approval_outcome`
  operands name an `approval` with `on_reject: continue` that dominates the decision.

**Plan.** `GraphPlan` is a frozen model. The Temporal workflow input is its canonical JSON
string (`canonical_graph_plan_json`: `sort_keys`, separators `,`/`:`, no NaN, at most
`GRAPH_MAX_PLAN_BYTES`). Steps are sorted by `node_id`; decision routes are sorted by port. A step
carries only the detail for its kind (`http`, `decision`, `fork`, `join`, `approval`). Fork
branch ids are `<fork node id>.<port>`; steps inside a branch carry `branch_path=(branch_id,)`.
`approval.task_approval_json` is the existing `proof.v1` canonical managed-task string; `on_reject`
is `fail` (default) or `continue`.

**Digests.** `definition_digest` uses the `proof.v1` rule unchanged (`workflow_definition_digest`).
`graph_plan_digest` is `sha256` of the canonical plan string and is the permanent start-journal
fingerprint for `graph.v1`. The golden definition digest is
`sha256:eb460782e52981008b8b6e3a4eb47a3a59e3ff5b1c53148da65e1b599cd16a24`.

**Compile signatures for RT-T03q.** Module `nexusflow.modules.durable_runtime.graph_preflight`
(constants `GRAPH_PREFLIGHT_MODULE`, `GRAPH_COMPILER_NAMES`):

- `compile_graph_plan(definition_json, binding, authorized_scope, *, inputs=None, debug=False, breakpoints=()) -> GraphPlan` (protocol `GraphPlanCompiler`).
- `validate_graph_plan_structure(definition_json, binding, authorized_scope) -> None` (protocol
  `GraphStructureValidator`; activation-only, no business inputs).
- `compile_release_plan(...)`: same arguments as `compile_plan`, returns `ExecutionPlan | GraphPlan`
  by `binding.runtime_version`.

`compile_plan` is not edited; it keeps failing closed with `PlanError` on decision, parallel and
join. Compile errors keep fixed messages (no input echo); `PermissionError` for scope mismatch
and for `debug` outside `dev` is unchanged. Compilation resolves managed-approval form bindings
exactly as `proof.v1` does and rejects workflow input larger than 64 KiB.

**Located error vocabulary** (`GRAPH_ISSUE_CODES`; paths are RFC 6901 under the project content):
`unsupported_kind`, `unsupported_error_routes`, `unsupported_activity`,
`unsupported_execution_mode`, `unmanaged_approval`, `invalid_http_input`, `invalid_decision_rule`,
`invalid_decision_operand`, `missing_default_branch`, `invalid_parallel`, `nested_parallel`,
`unmatched_parallel`, `unstructured_parallel`, `unmatched_join`, `invalid_split`. Existing
foundation/graph codes (`unmatched_join`, `invalid_split`, ...) are reused where they exist.

## 2. Runtime-version routing and activation binding

The runtime version is chosen **explicitly at activation** and never inferred. The activation
request already carries `runtime_version` (default `proof.v1`); it is stored with the activation
record and returned as `ReleaseBinding.runtime_version` by the active-release resolver. Allowed
values are `RUNTIME_VERSIONS = ("proof.v1", "graph.v1")`.

- Existing activations, plans, pinned runs and fingerprints stay `proof.v1` and are not recomputed.
- Activation with `graph.v1` runs `validate_graph_plan_structure` and requires the capability
  `connector.http.json.v1` (`GRAPH_REQUIRED_CAPABILITIES`) and the pinned HTTP descriptor identity.
  Missing capability or descriptor mismatch fails activation with a stable located error.
- Browser release controls (F03-T008e) send `graph.v1` when the workflow contains a `decision`,
  `parallel` or `join` node; a mismatch is a preflight error in both directions.
- Registered workflow types: `proof.v1 -> NexusFlowProofV1`, `graph.v1 -> NexusFlowGraphV1`
  (`WORKFLOW_TYPES`). Graph activities use the new activity types
  `nexusflow.graph.http_mock` and the existing `nexusflow.tasks.create`.
- Operation id for `ActivityCall` is unchanged: `<execution id>:<node id>` (`graph_operation_id`).
  The HTTP result id is the connector policy's `http-<sha256>` derivation.

**Every hard-coded `proof.v1` site** is inventoried in `PROOF_V1_ROUTING_SITES` and a contract test
fails when code and inventory disagree:

| Module | Role | Handled by |
|---|---|---|
| `durable_runtime/preflight.py` | compile route | RT-T03q (`graph_preflight`; `compile_plan` untouched) |
| `durable_runtime/temporal_starts.py` | start route and journal fingerprint | RT-T03q |
| `durable_runtime/workflow.py` | `ProofWorkflow` guard | untouched; `graph_workflow.py` is new (RT-T02a) |
| `durable_runtime/task_creation.py` | task-activity guard | HT-T05l / RT-T03q |
| `durable_runtime/types.py` | binding default | untouched (default stays `proof.v1`) |
| `connectors/temporal_{mock,http,email}_policy.py` | activity workflow-type policy | F08-T05t (mock only; http/email live policies stay `proof.v1`) |
| `designer_debugger/service.py`, `designer_debugger/temporal.py` | debug session and handler routing | DB-T02o |
| `apps/api_backend.py` | snapshot query route | NF-T015j (works unchanged if `NexusFlowGraphV1` exposes `snapshot`) |
| `apps/local_runtime.py` | worker registration | NF-T015j |
| `package_promotion/types.py` | activation default | untouched |
| `package_promotion/{materialization_types,package_format}.py` | `Literal["proof.v1"]` package manifest | deferred with F09 (package transfer is outside the slice) |

`NexusFlowGraphV1` must expose the same `snapshot`, `debug_events`, `debug_reconnect`,
`debug_breakpoints`, `step_output` queries and `control`, `replace_breakpoints`, `complete_task`
updates as `ProofWorkflow` (same names, same receipts), so existing clients keep working.

## 3. Built-in HTTP node

- Identity: `HTTP_JSON_ACTIVITY_REF` = `nexus.http.json` `1.0.0` with digest
  `sha256:fd1e7307dff1a791a095e58d9014110e4bf52fd40e4829da835f00f04227be82`. A contract test pins
  it to `http_json_activity_descriptor().activity_ref`; descriptor drift fails the build.
- Node input `HttpNodeInput` (literal only, no bindings, headers, credentials or secrets):
  `connection_id`, `connection_revision` (the connection reference), `execution_mode: "mock"`,
  `fixture_digest` (the pinned mock fixture reference), `method`, `path` (starts with one `/`,
  never `//`), optional `json_body` (not for GET/HEAD). Field names equal `HTTPJSONActivityInput`.
- Output `HttpNodeOutput`: `operation_id`, `status_code`, `execution_mode` only; no headers or
  body. It is private to the run: decisions read only `status_code`; progress and debug events
  never carry it; debug output inspection shows the same three values through the existing
  redaction path.
- Execution policy: `timeout_seconds` 30, `maximum_attempts` 1 (the descriptor policy); a mock
  mismatch is a non-retryable node failure.
- Live mode, custom activities, connector secrets and per-node headers are outside `graph.v1`.

## 4. Decisions and failure semantics

Operands: `input` (JSON Pointer `/a/b`, object paths only, depth at most 8, never the empty
pointer), `status_code` and `approval_outcome` (`approved`/`rejected`). Operators `eq`, `ne`,
`gt`, `gte`, `lt`, `lte` (numbers only) and `in` (literal list of at most 16). Literals are
strings (at most 256), numbers or booleans. A missing pointer or a type mismatch makes the
condition false for every operator, including `ne`. At most 8 rules.

Approval: a rejected decision fails the node and the run when `on_reject` is `fail`; with
`continue` the node completes and `approval_outcome` is `rejected`. Branch failure: when a branch
node fails, running siblings are cancelled (`skipped`, reason `branch_cancelled`), unreached nodes
become `skipped` (reason `run_failed`), the run fails. A completed sibling stays `completed`.

## 5. Payload-free per-node progress

Route: `GET /projects/{project_id}/executions/{execution_id}/progress` (`PROGRESS_ROUTE`),
permission `run.read`, scoped like the existing execution status route and additive to it. Body
`ExecutionProgress`: `execution_id`, `release_id`, `definition_digest`, `runtime_version`,
`run_state` (`dispatch_pending|running|waiting_approval|completed|failed|cancelled`), `revision`
and `nodes` sorted by id. Each node: `node_id`, `state`
(`pending|running|waiting_approval|completed|failed|skipped`), `branch_path`, `route_port` (only on
a completed decision) and `skip_reason` (`route_not_taken|branch_cancelled|run_failed`, only when
skipped). No inputs, outputs, form values, task ids, errors or timestamps; at most
`PROGRESS_MAX_BYTES` (16 KiB). `revision` is a monotonic count of progress-changing transitions.
Workflow query `node_progress` serves open runs. Reads of closed runs must work without a worker
(RT-T03r picks the mechanism, for example the workflow result or failure details, with the same
wire shape). `waiting_approval` as `run_state` means every live node waits on an approval.

## 6. Debug additions (DB-T01o)

- Gated steps: `activity`, `approval`, `decision`. `parallel` and `join` are structural and never
  pause. Breakpoints may name gated nodes only (`wait` is not a `graph.v1` kind).
- Every node emits `step_started`/`step_completed`. New kinds: `decision_routed` (carries `port`),
  `fork_started`, `join_completed`. `GraphDebugEvent` is a strict superset of `DebugEvent`
  (adds `branch_path` and `port`) and is served only for `graph.v1` sessions; `proof.v1` pages
  keep rejecting new kinds. Page size 25 and retention 256 are unchanged.
- **Serialized frontier.** Ready, not-yet-started gated nodes are ordered by node id ascending
  and stepped one at a time. `GraphDebugFrontier` (`order`, `next_node_id`, `queued`, `in_flight`)
  is added as top-level `frontier` on the `graph.v1` status and reconnect responses. A command's
  `node_id` must equal `next_node_id` (also `Snapshot.node_id`): the queue head, else the first
  in-flight node. Command identity, receipts, `step_over`/`continue`/`cancel` and revisions are
  unchanged. A branch that waits on an approval stays in flight while the next ready node pauses.
- Inspection: `GET /projects/{project_id}/debug-sessions/{session_id}/steps/{node_id}/route`
  returns `DecisionRouteInspection` (`port`, `rule_index`, null for the default); an HTTP step's
  output inspection returns the status-only values above through the existing output route.
- **Deferred:** concurrent stepping of multiple parallel branches (DB-FR-05/DB-A4).

## 7. Golden fixtures

`nexusflow/tests/fixtures/mvp_slice/` holds the valid `mvp-slice` project (HTTP mock, decision,
fork, one approval branch and one HTTP branch, join, two ends), a second valid graph (decision
on an approval outcome), 11 invalid variants with expected located codes, a hand-authored
expected plan, four expected transition traces, serialized debug events and frontier checkpoints,
and mocked API responses for TypeScript lanes. Python (`graph_contracts`) and web
(`mvp-slice-fixtures.test.ts`) lanes read the same files; a freshness test rebuilds them.

## Consequences and open questions

- Evidence is contract-level only: Pydantic models, golden JSON and pure unit tests. No
  interpreter, Temporal run, browser or production-provider acceptance is claimed.
- Open for the contract owner: (a) explicit activation-time runtime selection versus workflow
  opt-in; (b) `on_reject` default and `continue` semantics; (c) missing-operand-is-false;
  (d) whether to admit branch-internal decisions later; (e) the closed-run progress mechanism.
- Proposed work-package changes are reported with the pull request, not decided here.
