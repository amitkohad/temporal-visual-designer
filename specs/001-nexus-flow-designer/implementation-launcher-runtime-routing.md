# Launcher runtime routing (NF-T015j-c)

Schedule, webhook and form-start ingress now share the same `runtime_version`
routing as manual/API starts when the local graph profile is enabled.

## Implemented boundaries

- `ApiBackend.start_service` remains the single routed start factory.
- `webhook_delivery`, `form_start_submit` and `schedule_fire` call that factory
  instead of hard-coding `AsyncStartService` (`proof.v1` only).
- `nexusflow-local serve` schedule poller uses `backend.schedule_fire`.
- Async schedule/webhook/form-start adapters accept
  `AsyncStartService | AsyncRoutedStartService` and look up reserved receipts in
  both proof and graph start repositories when graph starts are configured.

## Verification

- `uv run pytest nexusflow/tests/api/test_graph_slice.py nexusflow/tests/runtime/test_webhooks.py nexusflow/tests/runtime/test_form_starts.py nexusflow/tests/runtime/test_schedules.py nexusflow/tests/local/test_schedule_profile.py nexusflow/tests/local/test_webhook_profile.py nexusflow/tests/local/test_form_start_profile.py -q`: 28 passed.
- Fake runtime port / in-process API only; not browser or production-provider acceptance.

## Remaining

Parent NF-T015j stays open until any remaining composition items are closed.
RT-T03q-d (proof replay across graph activation/rollback) remains separate.
