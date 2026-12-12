# Environment bindings (BindingRevision)

Destination **configuration** snapshots (ADR 0035) store non-secret JSON used for
schema readiness. Environment **bindings** (ADR 0080 / C05) are a separate
immutable mapping from package connection declarations to target-local connection
IDs/revisions and opaque `secret_reference` labels.

Packages never contain secret values or environment addresses. Before a project
can activate with real connectors in UAT/Prod, an administrator prepares a
`BindingRevision` in the target scope. Exact retries keep the original receipt;
changed mappings under the same revision conflict.

This freeze defines the Python contracts and production provider Protocols only.
There is no BindingRevision HTTP API, SQLite store, or secure package-transfer
automation yet. Activation still pins `configuration_revision`; pinning
`binding_revision_id` on the active pointer is a follow-on schema change.

See [ADR 0080](decisions/0080-package-trust-bindings.md) and
[implementation evidence](../specs/001-nexus-flow-designer/implementation-package-trust-bindings.md).
