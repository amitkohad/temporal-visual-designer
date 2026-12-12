# Implementation evidence: `graph.v1` debugger (MVP WP-F: DB-T02o, DB-T05n, DB-T03b)

Contracts: [ADR 0073](../../docs/decisions/0073-graph-v1-mvp-contracts.md) section 6, frozen models in `nexusflow/contracts/graph.py`, golden `nexusflow/tests/fixtures/mvp_slice/expected_debug_events.json` and `api_responses.json`.

## Scope delivered

- **DB-T02o (done):** the `NexusFlowGraphV1` interpreter accepts Dev debug plans. Gates apply to `activity`, `approval` and `decision`. `parallel`/`join` emit `fork_started`/`join_completed` only, and decisions emit `decision_routed` with the port. Pending branch gates queue in node-id order, and only the queue head pauses. Commands must name `frontier.next_node_id` at the current revision. Handler names and types match `ProofWorkflow` (`control`, `replace_breakpoints`, `snapshot`, `debug_reconnect`, `debug_events`, `debug_breakpoints`, `step_output`), plus the named queries `debug_frontier` and `decision_route`. Normal runs refuse every debug query and command. Preflight now admits Dev-only debug plans whose breakpoints reference gated steps; UAT/Prod stay refused. Routing sites:
  - `designer_debugger/temporal.py`: `start` routes a `GraphPlan` to `GraphStartDispatcher`; exact-run graph status, reconnect, events and route queries.
  - `designer_debugger/service.py`: `DebugStart.runtime_version` is explicit. It is omitted from serialization when unset, so stored proof checksums are unchanged. Compilation goes through `compile_release_plan`. Graph branches validate snapshot, frontier, events and route against the frozen plan. Breakpoint targets use `GRAPH_GATED_KINDS`.
  - `designer_debugger/repository.py`: stores and decodes `GraphPlan`, and binds `request.runtime_version` to the plan.
  - The new `inspect_route` method reports only the port and rule a completed decision took. It cross-checks them against the frozen rules.
- **DB-T05n (done):** compose `graph.v1` with the existing signed debug session, inspection, events and reconnect APIs and with the local launcher slice profile (`enable-debugger` + `enable-graph`). Service composition uses real `TemporalDebugRuntime`, SQLite session repository and dispatch journal, interpreter, task service and completion journal on real local Temporal. Signed HTTP returns graph response types (frontier, branch/port), exposes `GET …/steps/{node_id}/route`, routes graph-aware debug readiness, and runs `GraphWorkflow` on the shared launcher worker. Acceptance covered through the real launcher: DB-A2 (UAT/Prod denied; foreign Dev author denied on owner session/reconnect/route; HTTP status output and redacted literal input), DB-A3 (pause/frontier survive launcher restart; resent command is idempotent and does not double-step), and draft debugging leaves the active release unchanged.
- **DB-T03b (done):** browser run view and debugger for `graph.v1` under `web/src/`:
  - Per-node run overlay from RT-T03r on normal runs (`data-run-state` on the Designer canvas).
  - Explicit interpreter selector; start carries `runtime_version` only for `graph.v1`.
  - Strict parsing of the frontier, event `branch_path`/`port` and decision routes in `web/src/debugger-api.ts`.
  - Frontier line, queued/in-flight overlay markers, branch and port on events, decision-route inspector, HTTP status step-output and redacted workflow inputs.
  - Polling reconnect via the existing atomic handoff (baseline + retained event page).
  - Verified with Vitest, Playwright fake-HTTP, and the signed-host live browser path (`web/e2e-live/mvp-slice.spec.ts`).

## Verification

```sh
uv run pytest -m integration nexusflow/tests/debugger/test_graph_debug_integration.py nexusflow/tests/debugger/test_graph_debug_service_integration.py
uv run pytest nexusflow/tests/debugger/test_graph_sessions.py nexusflow/tests/runtime/test_graph_preflight.py
uv run pytest -m integration nexusflow/tests/system/test_mvp_slice.py::test_dev_debug_session_steps_the_slice_and_matches_the_golden_events nexusflow/tests/system/test_mvp_slice.py::test_dev_debug_pause_survives_launcher_restart
cd web && npx vitest run src/debugger-graph-api.test.ts tests/DebuggerPanel.test.tsx
cd web && npx playwright test e2e/debugger-graph.spec.ts
cd web && npm run build && npm run test:e2e:live
```

- `test_graph_debug_integration.py` (7 tests, real Temporal, fake ports): the stepped review run matches the golden event stream, frontier checkpoints and pages exactly. The decision route, status-only step output and replay are checked. Mid-fork status equals `api_responses.debug_status`. The pause and its frontier survive a worker restart (DB-A3), followed by replay. Continue stops only at the requested branch breakpoint. Commands are bound to the head and revision, with breakpoint validation and duplicate receipts. Cancel at a paused gate dispatches nothing further, and the history replays. The default route has a null `rule_index`. Normal runs refuse debug reads.
- `test_graph_debug_service_integration.py` (2 tests, real Temporal through the service and adapter):
  - The session steps the fork/join and decision, and the full streamed page set equals the golden events. Status, reconnect and route inspection match the API samples. The HTTP output is status-only, the literal input is redacted, and the history replays.
  - Session reads are bound to their owner (a foreign actor gets `forbidden`), commands to the head node, and starts to Dev placement (a UAT start gets `forbidden`). A branch breakpoint holds a serialized pause, and cancelling there makes no further HTTP calls.
- `test_mvp_slice.py` (signed host, real Temporal + launcher profile): golden debug stepping, frontier serialization, route inspection, status-only HTTP output, redacted inputs, UAT/Prod denial, foreign Dev author denial on owner session/reconnect/route, activation undisturbed; separate restart test proves pause/frontier survive launcher restart with idempotent resent commands (DB-A3).
- `test_graph_sessions.py` (20 tests, fake runtime):
  - Legacy `DebugStart` bytes are unchanged.
  - A graph plan persists, and its event pages validate as the frozen `GraphDebugEvents`.
  - Non-gated breakpoints are refused.
  - Tampered frontiers, snapshots and events, and routes the frozen rules cannot produce, are rejected.
- Web: `debugger-graph-api.test.ts` (14) and `DebuggerPanel.test.tsx` (5) run in Vitest. `e2e/debugger-graph.spec.ts` uses Playwright with fake HTTP that replays the golden fixtures. `e2e-live/mvp-slice.spec.ts` drives a `graph.v1` Dev debug session on the real launcher (step, continue, decision route, step output, redacted inputs, reconnect baseline retaining completed status and redacted inspection).

## Apps composition (NF-T015j-b / NF-T016c/d)

1. `apps/api.py`: return `GraphDebugStatus | DebugStatus`, `GraphDebugReconnect | DebugReconnect` and `GraphDebugEventPage | DebugEvents` from the status, reconnect and events routes, plus `GET …/debug-sessions/{session_id}/steps/{node_id}/route` returning `DecisionRouteInspection`.
2. Graph-aware activation readiness for debug starts (`RoutedActivationReadiness`).
3. Local launcher debug worker registers `GraphWorkflow` with `graph_worker_options` on the shared proof/graph task queue.

Verified through signed HTTP and the live browser path above. No further `nexusflow/apps/**` edits were required for this close-out.

## Non-claims

- Fake-port tests alone are not production-provider evidence. Live acceptance uses the local-demo token and mock connector only; no Entra or UX/accessibility claim.
- No true parallel-frontier stepping (DB-A4). Gates are serialized by design.
- Managed approval waits are not cancellable or steppable from the debugger. The approval is completed through Tasks.
- Parent DB-T03 / DB-T05 / NF-T011b remain open for streaming, parallel reconciliation, general variable inspection, managed-task cleanup/expiry and full DB-A* beyond this thin slice.
