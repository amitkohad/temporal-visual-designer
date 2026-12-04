# Golden `mvp-slice` fixtures (ADR 0073)

Shared by the Python contract tests (`nexusflow/tests/graph_contracts`) and the web lane
(`web/src/mvp-slice-fixtures.test.ts`). Regenerate with
`uv run python nexusflow/tests/fixtures/mvp_slice/build_fixtures.py`; never edit the JSON by hand
(`test_fixtures_are_fresh` fails when the files differ from the generator). The plan, traces and
event streams are authored literals, not output of any compiler or interpreter.

| File | Content |
|---|---|
| `project.json` | Valid project body (`project_id`, `name`, `content` with layout) for workflow `mvp-slice`: `start`, HTTP mock `fetch`, decision `route` (`hold`/`review`/default `auto`), `fork`, approval `approve` (branch 1), HTTP mock `audit` (branch 2), `join`, ends `done` and `stopped` |
| `workflow.json` | The workflow alone (`content.workflows[0]`) |
| `inputs.json`, `binding.json` | Workflow inputs (`review` amount 2500, `auto` amount 50) and the release binding (`runtime_version: graph.v1`) |
| `expected_plan.json` | Canonical `GraphPlan` the compiler must produce for `review` input, non-debug |
| `expected_trace.json` | Four scenarios (`review-approved`, `auto-route`, `review-rejected`, `audit-fails`): ordered transitions, partial order for normal runs, final progress |
| `expected_debug_events.json` | Serialized debug stream (stepping every gate) of `review-approved` with page boundaries and frontier checkpoints |
| `api_responses.json` | Mocked responses for TypeScript lanes: validation, progress (`running`, `waiting_approval`, `completed`, `failed`), debug status with frontier, two event pages, HTTP step output, route inspection |
| `valid/approval-outcome-route.json` | Second valid graph: decision on an approval outcome with `on_reject: continue` |
| `invalid/*.json`, `invalid/expected.json` | Eleven invalid variants and their expected `{path, code}` located errors (paths are relative to the project content) |

`revision` in progress samples equals the number of trace entries folded so far.
