# ADR 0082: Secure cross-environment package transfer contracts

Status: accepted for the Feature 09 secure-transfer **contract freeze** (F09-T01b / T05b partial). No HTTP routes, persistence adapters, live automation, Azure/blob providers, or React changes are introduced by this decision.

## Context

ADR 0080 deferred automated secure Dev→UAT/Prod package transfer: authenticated handoff of ZIP bytes between environment scopes without manual download/upload. Today's verified path remains manual:

1. Source `package.export` (ADR 0032)
2. Operator download / offline validate
3. Target `package.import` stage (ADR 0033)
4. Explicit materialize (ADR 0034)
5. Explicit activate (ADR 0011; optional BindingRevision pin per ADR 0081)

F09-FR03 requires import, validation, and activation to stay separate. Before F09-T05b can close secure transfer, hosts need frozen operation identity, dual-scope authorization, same-organization policy (C04), and non-activation guarantees.

## Decision

### What secure transfer is

Freeze a **Protocol-only** `SecurePackageTransferPort` that moves already-exported whole-project package bytes from a **source** organization/environment into the **target** environment as a `staged` package import equivalent. Transfer replaces only the manual download→upload hop. It does **not** replace export, materialize, or activate.

### Operation identity

Freeze `SecurePackageTransferRequest` / `SecurePackageTransferReceipt`:

- Caller-selected transfer `operation_id` (exact retries preserve the first committed receipt; changed identities under the same ID conflict — same idempotency posture as staging/materialize).
- Source release identity: `project_id`, `release_id`, `package_digest`, and source release `source_revision`.
- Target staged-import identity: caller-selected `target_operation_id` that becomes the target's ADR 0033 import operation ID.
- Source and target `Scope` are method arguments, not embedded secrets or placement overrides.
- Receipt `state` is always `staged`. No activating, materializing, or catalog-publishing states exist on this contract.

### Authorization and scope policy

- Same `organization_id` on source and target is mandatory (C04). Cross-organization transfer is out of scope.
- Source and target `environment_id` values must differ (Dev→UAT, UAT→Prod, Dev→Prod are in-policy shapes; same-environment "transfer" is invalid).
- Hosts must authorize fresh scoped `package.export` on the source **and** fresh scoped `package.import` on the target for the actor before bytes move. Existing Prod policy still applies: production intake requires production_support, not Dev-only business_author.
- Package checksums remain integrity of inspected bytes only (ADR 0080); transfer does not grant executable trust or destination catalog publication.

### Non-activation and manual-path relationship

| Step | Manual path today | After secure transfer |
|---|---|---|
| Export published release | Required | Still required (or equivalent source-side export identity) |
| Operator download/upload ZIP | Required | **Replaced** by `SecurePackageTransferPort.transfer` |
| Target staged import | Required | **Produced** by transfer (`state=staged`) |
| Materialize destination release | Explicit | Still explicit (ADR 0034) |
| Activate / pin BindingRevision | Explicit | Still explicit (ADR 0011 / 0081) |

Transfer must not write project drafts, catalog artifacts, releases, active pointers, BindingRevisions, configuration snapshots, or execution state. Downstream Promote/ProdSupport UIs may keep using manual stage APIs; wiring UI to the transfer port is later work.

### Protocol-only boundary

No Azure Service Bus/blob handoff, Key Vault, live Entra multi-env grants, Temporal workflows, or HTTP routes in this freeze. Contract tests validate shapes, same-org/distinct-env helpers, non-activating receipts, and runtime-checkable ports with fixtures only.

## Consequences

- F09-T05b production providers remain open; this freeze unblocks them with a stable identity/authz contract.
- ADR 0080 "secure transfer deferred" is satisfied by this follow-on ADR. Local/fake-port transfer (signed HTTP + SQLite receipts) and React Promote transfer UI landed separately; Azure/production providers and ProdSupport transfer UI remain deferred.
- Evidence: [implementation-secure-package-transfer.md](../../specs/001-nexus-flow-designer/implementation-secure-package-transfer.md), [implementation-react-secure-transfer.md](../../specs/001-nexus-flow-designer/implementation-react-secure-transfer.md). Cross-links: [ADR 0032](0032-project-package-export.md), [ADR 0033](0033-project-package-intake.md), [ADR 0034](0034-package-materialization.md), [ADR 0080](0080-package-trust-bindings.md).
