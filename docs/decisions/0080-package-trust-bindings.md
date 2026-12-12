# ADR 0080: Package trust, BindingRevision, and production provider ports

Status: accepted for the Feature 09 contract freeze (F09-T01b partial). No persistence, HTTP routes, secure transfer automation, or live production providers are introduced by this decision.

## Context

Local package promotion already freezes export (ADR 0032), staging (ADR 0033), materialization CAS (ADR 0034), non-secret destination configurations (ADR 0035), and target-local activation (ADR 0011). Those increments pin `configuration_revision` and require destination catalog publication for executable digests. Shared contracts still require a distinct `BindingRevision` (C05), executable trust beyond checksums (C03–C04 / F09-FR02), and production provider ports before cross-environment acceptance can close.

Local materialization request/receipt/CAS identity was already frozen as F09-T01g / ADR 0034. Remaining F09-T01b scope is therefore trust/provenance, BindingRevision vs configuration snapshots, and Protocol-only production provider ports. Secure package-transfer automation remains deferred to a follow-on freeze under F09-T05b.

## Decision

### Trust and provenance

- Package and archive checksums (SHA-256 digests) establish integrity of inspected bytes only. They are not publisher signatures, source provenance, or permission to execute.
- Destination catalog publication of exact activity digests remains the executable-trust gate for custom artifacts (C03). An imported package never auto-grants execution trust.
- Same-organization promotion remains the initial policy (C04). Cross-organization transfer is out of this freeze.
- Optional cryptographic package signatures are explicitly deferred; hosts must not treat missing signatures as trust failure until a later ADR freezes signature fields.

### BindingRevision (C05)

Freeze an immutable, organization/environment/project-scoped `BindingRevision`:

- Caller-selected `binding_revision` identity plus a project-local monotonic sequence.
- Maps package connection declarations (logical names / connector kinds) to environment-local connection IDs and revisions already administered in the target.
- May include opaque `secret_reference` labels only (`repr=False` on wire models). Secret values are never stored in BindingRevision, packages, activation receipts, or workflow history.
- Orthogonal to ADR 0035 destination configuration snapshots: configurations hold non-secret JSON validated against release schemas; BindingRevision maps connections/secret refs. Activation continues to pin `configuration_revision` for this freeze; evolving the active pointer to also pin `binding_revision_id` (C05) is a follow-on schema change after persistence lands.
- Exact retries preserve original metadata; changed mappings under the same revision conflict. Rotation of secret material is outside the revision document—rotation updates the secret provider while the reference identity may stay stable under audited policy.

### Production provider ports (Protocol only)

Freeze host ports that later production adapters must satisfy. No Azure, Key Vault, blob, or live Entra implementation is included:

- `ArtifactStorePort` — content-addressed get of approved executable bytes by digest within a scope; never executes code.
- `BindingRepositoryPort` — put/get/list BindingRevision metadata and records without returning secret values.
- `SecretReferenceResolverPort` — resolve a scoped secret reference to a private credential handle inside an authorized worker; never echo values into errors, APIs, or history.
- `WorkerCapabilityPort` — declare whether a scope can host a release's required capabilities/runtime (existing readiness may compose this later).

### Secure transfer

Automated secure Dev→UAT/Prod package transfer (authenticated handoff of ZIP bytes between environment scopes without manual download/upload) is **not** frozen here. Manual export/stage via existing signed APIs remains the verified path. Follow-on [ADR 0082](0082-secure-package-transfer.md) freezes transfer operation identity, authorization, and non-activation guarantees (Protocol/types only); live automation remains open under F09-T05b.

## Consequences

- Contract tests validate BindingRevision shapes and reject embedded secret values / blank references.
- Local BindingRevision persistence and signed metadata-only HTTP (F09-T02b store slice) landed separately; see [implementation-binding-revision-store.md](../../specs/001-nexus-flow-designer/implementation-binding-revision-store.md). Optional activation pin of `binding_revision_id` landed as [ADR 0081](0081-activation-binding-revision-pin.md). Secure-transfer contracts landed as [ADR 0082](0082-secure-package-transfer.md). Temporal start-plan BindingRevision pin landed as [ADR 0083](0083-start-plan-binding-revision-pin.md). Local/fake adapters for artifact store, secret-reference resolver, and worker capability ports landed separately; see [implementation-local-provider-ports.md](../../specs/001-nexus-flow-designer/implementation-local-provider-ports.md). Live transfer automation, end-to-end F09-A browser acceptance, and Azure/Key Vault/live Entra production providers remain open.
- Evidence: [implementation-package-trust-bindings.md](../../specs/001-nexus-flow-designer/implementation-package-trust-bindings.md); walkthrough: [environment-bindings.md](../environment-bindings.md).
