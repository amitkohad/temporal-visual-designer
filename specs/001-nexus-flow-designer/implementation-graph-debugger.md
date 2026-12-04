# Implementation evidence: `graph.v1` debugger (MVP WP-F: DB-T02o, DB-T05n, DB-T03b)

Contracts: [ADR 0073](../../docs/decisions/0073-graph-v1-mvp-contracts.md) section 6, frozen models in `nexusflow/contracts/graph.py`, golden `nexusflow/tests/fixtures/mvp_slice/expected_debug_events.json` and `api_responses.json`.

## Scope delivered

- **DB-T02o (done):** the `NexusFlowGraphV1` interpreter accepts Dev debug plans. Gates apply to `activity`, `approval` and `decision`. `parallel`/`join` emit `fork_started`/`join_completed` only, and decisions emit `decision_routed` with the port. Pending branch gates queue in node-id order, and only the queue head pauses. Commands must name `frontier.next_node_id` at the current revision. Handler names and types match `ProofWorkflow` (`control`, `replace_breakpoints`, `snapshot`, `debug_reconnect`, `debug_events`, `debug_breakpoints`, `step_output`), plus the named queries `debug_frontier` and `decision_route`. Normal runs refuse every debug query and command. Preflight now admits Dev-only debug plans whose breakpoints reference gated steps; UAT/Prod stay refused. Routing sites:
  - `designer_debugger/temporal.py`: `start` routes a `GraphPlan` to `GraphStartDispatcher`; exact-run graph status, reconnect, events and route queries.
  - `designer_debugger/service.py`: `DebugStart.runtime_version` is explicit. It is omitted from serialization when unset, so stored proof checksums are unchanged. Compilation goes through `compile_release_plan`. Graph branches validate snapshot, frontier, events and route against the frozen plan. Breakpoint targets use `GRAPH_GATED_KINDS`.
  - `designer_debugger/repository.py`: stores and decodes `GraphPlan`, and binds `request.runtime_version` to the plan.
  - The new `inspect_route` method reports only the port and rule a completed decision took. It cross-checks them against the frozen rules.
- **DB-T05n (partial):** the debug session service is composed with the real `TemporalDebugRuntime`, the SQLite session repository and dispatch journal, the interpreter, the task service and the completion journal, on real local Temporal. Fake ports stand in for project authorization, activation readiness and the mock-mode HTTP adapter. HTTP step output is projected status-only (`operation_id`, `status_code`, `execution_mode`). The literal HTTP request stays fully redacted under the descriptor input schema. Foreign actors and non-Dev placements are denied. Signed HTTP routes and launcher composition live in `nexusflow/apps/**` and remain open (see below).
- **DB-T03b (partial):** the React debugger has these additions:
  - An explicit interpreter selector. The start request carries `runtime_version` only for `graph.v1`.
  - Strict parsing of the frontier, event `branch_path`/`port` and decision routes in `web/src/debugger-api.ts`.
  - A frontier line, queued/in-flight overlay markers, branch and port on events, and a "Decision route" inspector.
  - The event list shows the most recent retained page and refreshes after each command.
  - A fix for a stale-closure poll that overwrote the inspector's node selection.

  These are verified against fake HTTP only.

## Verification

```sh
uv run pytest -m integration nexusflow/tests/debugger/test_graph_debug_integration.py nexusflow/tests/debugger/test_graph_debug_service_integration.py
uv run pytest nexusflow/tests/debugger/test_graph_sessions.py nexusflow/tests/runtime/test_graph_preflight.py
cd web && npx vitest run src/debugger-graph-api.test.ts tests/DebuggerPanel.test.tsx
cd web && npx playwright test e2e/debugger-graph.spec.ts
```

- `test_graph_debug_integration.py` (7 tests, real Temporal, fake ports): the stepped review run matches the golden event stream, frontier checkpoints and pages exactly. The decision route, status-only step output and replay are checked. Mid-fork status equals `api_responses.debug_status`. The pause and its frontier survive a worker restart (DB-A3), followed by replay. Continue stops only at the requested branch breakpoint. Commands are bound to the head and revision, with breakpoint validation and duplicate receipts. Cancel at a paused gate dispatches nothing further, and the history replays. The default route has a null `rule_index`. Normal runs refuse debug reads.
- `test_graph_debug_service_integration.py` (2 tests, real Temporal through the service and adapter):
  - The session steps the fork/join and decision, and the full streamed page set equals the golden events. Status, reconnect and route inspection match the API samples. The HTTP output is status-only, the literal input is redacted, and the history replays.
  - Session reads are bound to their owner (a foreign actor gets `forbidden`), commands to the head node, and starts to Dev placement (a UAT start gets `forbidden`). A branch breakpoint holds a serialized pause, and cancelling there makes no further HTTP calls.
- `test_graph_sessions.py` (20 tests, fake runtime):
  - Legacy `DebugStart` bytes are unchanged.
  - A graph plan persists, and its event pages validate as the frozen `GraphDebugEvents`.
  - Non-gated breakpoints are refused.
  - Tampered frontiers, snapshots and events, and routes the frozen rules cannot produce, are rejected.
- Web: `debugger-graph-api.test.ts` (14) and `DebuggerPanel.test.tsx` (5) run in Vitest. `e2e/debugger-graph.spec.ts` uses Playwright with fake HTTP that replays the golden fixtures. It steps fetch, route, approve and audit in node-id order, waits out the approval, reconnects to completion, then inspects the route (`review`, rule index 1), the HTTP status output and redacted workflow inputs.

## Apps edits (made in NF-T016c/d; evidence: `nexusflow/tests/system/test_mvp_slice.py`, `web/e2e-live/mvp-slice.spec.ts`)

1. `apps/api.py`: return `GraphDebugStatus | DebugStatus`, `GraphDebugReconnect | DebugReconnect` and `GraphDebugEventPage | DebugEvents` from the status, reconnect and events routes. The graph types subclass the proof types, so today's routes type-check, but FastAPI serializes with the declared model and drops `frontier`, `branch_path` and `port`. Also add `GET …/debug-sessions/{session_id}/steps/{node_id}/route` returning `DecisionRouteInspection` via `DebugSessionService.inspect_route`.
2. The debug activation-readiness port: route `request.runtime_version == "graph.v1"` to `validate_graph_plan_structure` and graph capability checks. `ProofActivationReadiness` rejects graph releases, so graph debug starts fail closed with `incompatible_release` on the current host.
3. The local launcher's debug worker must register `GraphWorkflow` with `graph_worker_options` on the debug task queue (NF-T015j). It already shares the proof worker's task queue, so the WP-I composition satisfies this; the system test exercises it.

All three are now implemented in `nexusflow/apps/api.py`, `api_backend.py` and `local_runtime.py`, and verified through signed HTTP on real local Temporal (`test_dev_debug_session_steps_the_slice_and_matches_the_golden_events`) and through the real browser (NF-T016d, a graph.v1 Dev debug session with decision route inspection and redacted inputs).

## Non-claims

- No signed-HTTP, launcher or real-backend browser acceptance. Fake-port tests are not production-provider evidence. Browser evidence is fake HTTP only. The real-Temporal browser path is NF-T016d.
- No true parallel-frontier stepping (DB-A4). Gates are serialized by design.
- Managed approval waits are not cancellable or steppable from the debugger. The approval is completed through Tasks.
