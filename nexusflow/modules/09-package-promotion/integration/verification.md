# F09 package promotion — local verification record

**Status:** Partial (local-demo / fake-port / Chromium subset only).  
**Task:** F09-T06 / NF-T013b local verification increment.  
**Parents remain open:** F09-T01b, F09-T02b, F09-T03, F09-T04b, F09-T05b, **F09-T06**, NF-T013b.  
**Python package:** `nexusflow/modules/package_promotion/` (import name). This file lives at the historical feature path named by F09-T06 (`nexusflow/modules/09-package-promotion/integration/`).

This record consolidates acceptance already landed across PRs **#136–#155**. It does **not** close production providers, live Entra, or full F09-A01–A06.

## Explicit non-claims

- No Azure Blob / Key Vault / live Entra production adapters.
- No full cross-environment F09-A01–A06 production close.
- No ProdSupport secure-transfer UI (Promote transfer UI only).
- No claim that F09-T06 parent acceptance (“all scenarios pass”) is complete.
- No mixed activation or secret export observed on the **local** paths below; production parity is unverified.

## Local subset verified (#136–#155)

| Area | PR | Evidence |
| --- | --- | --- |
| Destination configurations (Promote list/put + Prod rollback + local-demo store) | [#136](https://github.com/amitkohad/temporal-visual-designer/pull/136) | [implementation-react-destination-configurations.md](../../../../specs/001-nexus-flow-designer/implementation-react-destination-configurations.md) |
| BindingRevision + trust/provider Protocol freeze (ADR 0080) | [#140](https://github.com/amitkohad/temporal-visual-designer/pull/140) | [implementation-package-trust-bindings.md](../../../../specs/001-nexus-flow-designer/implementation-package-trust-bindings.md), [ADR 0080](../../../../docs/decisions/0080-package-trust-bindings.md) |
| Local BindingRevision store (`bindings.db`) | [#143](https://github.com/amitkohad/temporal-visual-designer/pull/143) | [implementation-binding-revision-store.md](../../../../specs/001-nexus-flow-designer/implementation-binding-revision-store.md) |
| Optional activation BindingRevision pin (ADR 0081) | [#145](https://github.com/amitkohad/temporal-visual-designer/pull/145) | [implementation-activation-binding-pin.md](../../../../specs/001-nexus-flow-designer/implementation-activation-binding-pin.md), [ADR 0081](../../../../docs/decisions/0081-activation-binding-revision-pin.md) |
| Promote BindingRevision Admin + activate pin | [#148](https://github.com/amitkohad/temporal-visual-designer/pull/148) | [implementation-react-binding-revisions.md](../../../../specs/001-nexus-flow-designer/implementation-react-binding-revisions.md) |
| ProdSupport BindingRevision Admin + activate pin | [#149](https://github.com/amitkohad/temporal-visual-designer/pull/149) | same BindingRevision evidence |
| Secure-transfer contract freeze (ADR 0082) | [#150](https://github.com/amitkohad/temporal-visual-designer/pull/150) | [implementation-secure-package-transfer.md](../../../../specs/001-nexus-flow-designer/implementation-secure-package-transfer.md), [ADR 0082](../../../../docs/decisions/0082-secure-package-transfer.md) |
| Local/fake-port secure package transfer | [#151](https://github.com/amitkohad/temporal-visual-designer/pull/151) | same secure-transfer evidence |
| Promote secure-transfer UI (never activates) | [#152](https://github.com/amitkohad/temporal-visual-designer/pull/152) | [implementation-react-secure-transfer.md](../../../../specs/001-nexus-flow-designer/implementation-react-secure-transfer.md) |
| Temporal start-plan BindingRevision pin (ADR 0083) | [#153](https://github.com/amitkohad/temporal-visual-designer/pull/153) | [implementation-start-plan-binding-pin.md](../../../../specs/001-nexus-flow-designer/implementation-start-plan-binding-pin.md), [ADR 0083](../../../../docs/decisions/0083-start-plan-binding-revision-pin.md) |
| Local/fake ADR 0080 provider ports (artifact / secret-ref / capability) | [#154](https://github.com/amitkohad/temporal-visual-designer/pull/154) | [implementation-local-provider-ports.md](../../../../specs/001-nexus-flow-designer/implementation-local-provider-ports.md) |
| Chromium Promote acceptance (F09-A01 local subset) | [#155](https://github.com/amitkohad/temporal-visual-designer/pull/155) | [implementation-f09-local-browser.md](../../../../specs/001-nexus-flow-designer/implementation-f09-local-browser.md); [promote-f09.spec.ts](../../../../web/e2e-live/promote-f09.spec.ts); [evidence](../../../../web/e2e-live/evidence/README.md) |

## F09-A mapping for this record

| Scenario | Local verification status |
| --- | --- |
| F09-A01 | Partial: secure transfer / stage leaves UAT activation unchanged until explicit Activate (API + Chromium Promote). |
| F09-A02 | Not closed here (API/fake-port negatives exist for some cases; not a production close). |
| F09-A03 | Not closed (rollback / in-flight coverage outside this local verification close). |
| F09-A04 | Not closed (Prod evidence path incomplete for production providers). |
| F09-A05 | Partial in API/fake-port suites for some retries; not claimed as full A05. |
| F09-A06 | Not closed. |

## Applicable commands (local subset)

Representative commands from the linked evidence (re-run as needed; CI also exercises suites):

```sh
# Binding / transfer / provider ports (unit + API as named in evidence)
uv run pytest nexusflow/tests/package_promotion/ -q --ignore-glob='*integration*'
uv run pytest nexusflow/tests/api/test_package_transfers.py \
  nexusflow/tests/api/test_activation_binding_pin.py -q

# Chromium Promote against real serve --ui + local Temporal
cd web && npm run build && npm run test:e2e:live -- promote-f09
```

Lint for touched package_promotion modules is recorded per-increment evidence (ruff / mypy); this consolidation does not re-assert a fresh full-tree lint gate.

## Guarantees observed on local paths

- Secure transfer stages a target import only; it does not activate.
- Destination configuration and BindingRevision list/put require `connection.manage` (organization_administrator on UAT in live stack).
- Activation may optionally pin an existing BindingRevision; start-plan rechecks the pin locally.
- Package exports exclude secrets; local secret-reference adapters must not echo material through Protocol errors / `repr`.

## Remaining for parent F09-T06 / NF-T013b

- Azure / Key Vault / live Entra production provider composition.
- ProdSupport transfer UI and full Prod evidence/attachment browser acceptance.
- Full F09-A01–A06 across real cross-environment production providers.
- Closing this parent only when the above are verified and this file is updated without the “partial” banner.
