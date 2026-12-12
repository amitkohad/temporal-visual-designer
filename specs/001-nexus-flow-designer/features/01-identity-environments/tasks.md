# Feature 01 tasks

Program gate: NF-T003 and later implementation authorization are required before any task below. Shared contracts take precedence; freeze feature-local contracts before parallel lanes. Integration depends on actual providers as listed in the program plan.

Backend core implementation started 2026-10-23; see ../../implementation-identity-environments.md. `[P]` lanes require disjoint paths and F01-T001 completion. NF-T003 is the program prerequisite; exact toolchain/test commands must already be selected.

- [x] F01-T001 Freeze C01/C10 fixtures, role matrix and scoped route inventory in `nexusflow/modules/01-identity-environments/contract/`. Prerequisite: NF-T003. Owner: feature lead. Acceptance: F01-A01–07 have deterministic fixtures; shared contract owner accepts any amendments.
- [x] F01-T002 [P] Implement token verification, directory lookup, grant policy and environment registry in `nexusflow/modules/01-identity-environments/backend/`. Prerequisite: F01-T001. Owner: backend agent. Acceptance: F01-A01–07 provider behavior.
- [ ] F01-T003 [P] Implement environment selection and role administration in `nexusflow/modules/01-identity-environments/ui/` against frozen fixtures. Prerequisite: F01-T001. Owner: UI agent. Acceptance: F01-A01/04/06 and accessible permission feedback.
- [ ] F01-T004 [P] Implement independent policy/token/directory fixtures and acceptance suites in `nexusflow/modules/01-identity-environments/tests/`. Prerequisite: F01-T001. Owner: test agent. Acceptance: F01-A01–07, includes cross-tenant streams/downloads and directory failure.
  - [x] F01-T004a Backend signed-token, policy, directory-failure/revocation and scoped persistence acceptance cases for F01-A01–07 (`nexusflow/tests/identity/`, 120 feature tests).
  - [x] F01-T004c Verify initial HTTP route authentication, fresh grants, environment/project/execution isolation, denial before remote status lookup and safe error envelopes with real signed-token policy and SQLite providers (`tests/api/`; ADR 0012).
  - [ ] F01-T004b Cross-tenant HTTP/download/stream route acceptance once actual routes exist; retain the original endpoint coverage requirement.
- [ ] F01-T005 Integrate the three lanes and real-provider adapter tests in `nexusflow/modules/01-identity-environments/integration/`; request composition changes from integration owner. Prerequisites: F01-T002–004 and real-Entra test configuration for provider smoke. Acceptance: all isolated cases pass, no fake identity in deployment mode, consumer conformance matrix passes.
  - [x] F01-T005a Config-gated Microsoft JWKS (+ optional Graph) adapters with recorded/mocked-boundary smoke; public `/api/v1/auth/browser`; local-demo remains default without Entra env ([implementation-entra-pilot.md](../../implementation-entra-pilot.md)).
  - [x] F01-T005b Browser MSAL Connect beside token paste in Projects/Tasks when browser auth is enabled.
  - [ ] F01-T005c Live Entra tenant smoke (consent, real JWKS, optional Graph overage/revocation, Entra task assignees).
    - [x] F01-T005c1 Hosted Dev Entra config surface + recorded Entra→projects critical-path smoke + app-registration/manual live checklist (no live credentials in agent env) ([implementation-entra-live-smoke.md](../../implementation-entra-live-smoke.md)).
    - [ ] F01-T005c2 Live tenant consent / real JWKS / optional Graph overage-revocation / Entra task assignees with operator credentials.
      - [x] F01-T005c2a Hosted Dev Entra author OID Dev assignees + `task_participant` grants with recorded/mocked inbox/decision critical path (no live tenant; groups and Temporal dual-placement remain open) ([implementation-entra-oid-assignees.md](../../implementation-entra-oid-assignees.md)).
      - [ ] F01-T005c2b Live tenant consent / real JWKS fetch with operator credentials (blocked without tenant/dashboard secrets).
      - [ ] F01-T005c2c Optional live Graph overage/revocation smoke with operator credentials (blocked without Graph client secret).
      - [x] F01-T005c2d Hosted Dev Graph/group-based Entra task assignees among author OIDs with recorded GroupResolver expansion + group `task_participant` grants (no live Graph claim) ([implementation-entra-group-assignees.md](../../implementation-entra-group-assignees.md)).
      - [ ] F01-T005c2e Temporal dual-placement / managed-approval creation on the Entra organization.
  - [ ] F01-T005d Remaining lane integration / consumer conformance / environment switcher UI (F01-T003).

F01-T002 is complete at its backend provider boundary: token verification, fresh directory lookup through an injected port, persisted grants and logical environment registry are implemented in `nexusflow/modules/identity_environments/`. F01-T004a is independently verified; F01-T004 remains open for actual endpoint coverage. F01-T005a/b deliver the pilot Entra adapter + browser sign-in wiring; F01-T005c1 ships Dev smoke prep without claiming live-tenant acceptance; F01-T005c2a/d deliver Hosted Dev Entra OID and Graph group assignees under recorded/mocked boundaries; live-tenant JWKS/Graph (c2b/c; blocked without operator secrets), Temporal dual-placement (c2e), and full integration remain open under F01-T005d and F01-T003. See [implementation-identity-environments.md](../../implementation-identity-environments.md), [implementation-entra-pilot.md](../../implementation-entra-pilot.md), [implementation-entra-live-smoke.md](../../implementation-entra-live-smoke.md), [implementation-entra-oid-assignees.md](../../implementation-entra-oid-assignees.md), and [implementation-entra-group-assignees.md](../../implementation-entra-group-assignees.md). Numbered paths above are ownership labels.

## MVP thin slice pointer

[MVP thin slice](../../tasks.md#mvp-thin-slice-re-scope-current-priority) uses dev-mode local-demo token auth (F01-T005a/b, verified) only. Deferred, not removed: F01-T005c2 remainder (live Entra / Graph / dual-placement), F01-T005d, F01-T003 (environment switcher/role admin UI), F01-T004b stream/download acceptance.
