# Environment bindings (BindingRevision)

Destination **configuration** snapshots (ADR 0035) store non-secret JSON used for
schema readiness. Environment **bindings** (ADR 0080 / C05) are a separate
immutable mapping from package connection declarations to target-local connection
IDs/revisions and opaque `secret_reference` labels.

Packages never contain secret values or environment addresses. Before a project
can activate with real connectors in UAT/Prod, an administrator prepares a
`BindingRevision` in the target scope. Exact retries keep the original receipt;
changed mappings under the same revision conflict.

An explicit host can configure `SQLiteBindingRepository` as
`ApiBackend.bindings`. The store keeps organization/environment/project-scoped
immutable revisions with canonical digests, verified actor/time, monotonic
project-local sequences, atomic quotas, and integrity-verified reads. The
standalone local demo persists administrator put/get/list revisions in
`.nexusflow-local/bindings.db`. List/put still require target-scoped
`connection.manage`. Responses are metadata-only; HTTP never returns connection
mapping payloads or secret values.

```http
PUT /projects/hr/bindings/uat-bind-v1
Authorization: Bearer …
Content-Type: application/json

{"connections":[{"declaration_name":"approvals-http","connector_kind":"http","connection_id":"uat-approvals","connection_revision":"v1","secret_reference":"kv-bearer"}]}
```

- `GET /projects/hr/bindings/uat-bind-v1`
- `GET /projects/hr/bindings?limit=50&before_revision=100`

Default quota is 1,000 revisions per scoped project; encoded payload limit is
32 KiB. Binding writes never activate or modify projects. Activation always pins
`configuration_revision` and may optionally also pin `binding_revision_id` when
the BindingRevision already exists in the target scope ([ADR 0081](decisions/0081-activation-binding-revision-pin.md)).
Absent pins keep legacy activation fingerprints. Starts copy the pin into the
Temporal start plan and re-check existence at resolve time
([ADR 0083](decisions/0083-start-plan-binding-revision-pin.md),
[evidence](../specs/001-nexus-flow-designer/implementation-start-plan-binding-pin.md)).
The React Promote and ProdSupport surfaces can list/select/put BindingRevisions
and pass the optional activate pin
([evidence](../specs/001-nexus-flow-designer/implementation-react-binding-revisions.md)).
Secure-transfer contracts (operation identity, dual-scope authz, non-activation)
are frozen in [ADR 0082](decisions/0082-secure-package-transfer.md). Local/fake-port
transfer (`POST /package-transfers`) stages the target without activating; see
[evidence](../specs/001-nexus-flow-designer/implementation-secure-package-transfer.md).
The React Promote surface can start a transfer and show the staged receipt
([evidence](../specs/001-nexus-flow-designer/implementation-react-secure-transfer.md));
it never implies activation. Local/fake artifact-store, secret-reference, and
worker-capability adapters for the ADR 0080 ports are recorded in
[evidence](../specs/001-nexus-flow-designer/implementation-local-provider-ports.md).
Azure/Key Vault/live Entra production providers and ProdSupport transfer UI
remain open.

See [ADR 0080](decisions/0080-package-trust-bindings.md),
[API](api.md#environment-binding-revisions), contract freeze
[evidence](../specs/001-nexus-flow-designer/implementation-package-trust-bindings.md),
store
[evidence](../specs/001-nexus-flow-designer/implementation-binding-revision-store.md),
and activation pin
[evidence](../specs/001-nexus-flow-designer/implementation-activation-binding-pin.md).
