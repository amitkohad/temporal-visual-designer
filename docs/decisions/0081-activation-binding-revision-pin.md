# ADR 0081: Optional BindingRevision pin on activation

Status: accepted for the Feature 09 activation-pointer slice (F09-T01b / T02b partial).

## Context

ADR 0011 freezes whole-project activation with a required destination `configuration_revision`. ADR 0080 freezes C05 `BindingRevision` and production provider Protocols; F09-T02b-binding-store landed local persistence and signed metadata-only administration. Shared contracts still expect activation CAS identity to include `binding_revision_id`. Secure transfer and Admin BindingRevision UI remain separate.

## Decision

- Add optional `binding_revision_id` on `ActivationRequest`, `ActivationSummary`, and HTTP `ProjectActivation`.
- Absent/`null` preserves legacy request fingerprints and response shapes (same additive pattern as ADR 0030 evidence).
- When present, activation readiness requires a configured `BindingRepositoryPort` and a successful integrity-verified `get` for that organization/environment/project identity before the pointer commits. Missing revisions yield readiness issue `/binding_revision_id` (`invalid_binding`); a missing provider yields `unavailable_binding`.
- Exact retries with the same pin retain the original receipt; a changed pin under the same `operation_id` conflicts.
- Rollback rechecks the pin the same way as configuration readiness.
- Do **not** require a pin merely because a host wires BindingRevision administration (local-demo already persists `bindings.db` while welcome activations omit pins).
- Do **not** propagate the pin into Temporal `ReleaseBinding` / start-plan journals in this slice (avoids fingerprint churn); start resolution continues to pin configuration only. Follow-on [ADR 0083](0083-start-plan-binding-revision-pin.md) lands start-plan propagation with omit-null journal fingerprints.

## Consequences

- Callers can optionally pin an existing BindingRevision on activate/rollback receipts and history.
- Secret values remain forbidden in BindingRevision and activation receipts.
- React Promote and ProdSupport BindingRevision list/select/put + optional activate pin landed separately; secure-transfer contracts landed as [ADR 0082](0082-secure-package-transfer.md). Temporal start-plan BindingRevision pin landed as [ADR 0083](0083-start-plan-binding-revision-pin.md). Live transfer automation, connection-declaration coverage gates, secret resolution, and production providers remain open.
- Evidence: [implementation-activation-binding-pin.md](../../specs/001-nexus-flow-designer/implementation-activation-binding-pin.md). Cross-links: [ADR 0011](0011-project-activation.md), [ADR 0080](0080-package-trust-bindings.md), [environment bindings](../environment-bindings.md).
