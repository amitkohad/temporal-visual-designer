# ADR 0083: BindingRevision pin on Temporal start plans

Status: accepted for the Feature 09 start-resolution slice (F09-T01b / T02b / T05b partial).

## Context

ADR 0081 freezes optional `binding_revision_id` on activation request/receipt/summary with existence checks before the pointer commits, and explicitly deferred Temporal `ReleaseBinding` / start-plan journal propagation to avoid fingerprint churn. Callers now need the pin durable on the start plan and re-checked when resolving an active release for local/fake ports.

## Decision

- Add optional `binding_revision_id` to proof `ReleaseBinding` and graph `GraphReleaseBinding` (and `ReleaseBindingLike`).
- `ActivatedReleaseResolver` copies the activation pin into the start binding. When present, it re-checks existence via `BindingRepositoryPort.get` (fail closed if the provider is missing or the revision is gone). Absent/`null` keeps legacy start behavior.
- **Omit-null journal rule:** absent pins are omitted from Temporal journal fingerprints (`asdict` pop for proof; model serializer pop for graph) so unmanaged legacy plans keep digests. Present pins intentionally change digests.
- Signed start receipts (`ExecutionAccepted`) surface the pin when set; omit when absent.
- Do **not** require a pin on every start; do **not** resolve secrets or enforce connection-declaration coverage here.

## Consequences

- Starts against a pinned activation carry a durable BindingRevision identity and refuse to resolve if the pin disappears before start.
- Production secret/capability providers, ProdSupport transfer UI, and F09-A browser acceptance remain open.
- Evidence: [implementation-start-plan-binding-pin.md](../../specs/001-nexus-flow-designer/implementation-start-plan-binding-pin.md). Cross-links: [ADR 0080](0080-package-trust-bindings.md), [ADR 0081](0081-activation-binding-revision-pin.md).
