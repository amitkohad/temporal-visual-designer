# NF-T016d live browser evidence

Committed Playwright artifacts from a passing `npm run build && npm run test:e2e:live`
run against real `nexusflow-local serve --ui` and a real local Temporal server
(dev-mode local-demo token and mock connector only).

| File                    | Contents                                                                        |
| ----------------------- | ------------------------------------------------------------------------------- |
| `tab-1-designer.webm`   | Primary Chromium tab (designer → publish → activate → start → progress → debug) |
| `tab-2.webm`            | Additional tab opened during the slice (Tasks approval)                         |
| `tab-3.webm`            | Additional tab opened during the slice                                          |
| `trace.zip`             | Playwright trace (`npx playwright show-trace trace.zip`)                        |
| `promote-f09.webm`      | F09 Promote Chromium path (secure transfer → config/bindings → activate pin)    |
| `promote-f09-trace.zip` | Playwright trace for `promote-f09.spec.ts`                                      |

Transient CI/local output remains under ignored `web/test-results-live/`. The
dedicated GitHub Actions job is `.github/workflows/e2e-live.yml` and uploads that
directory as the `e2e-live-results` artifact on every run.
