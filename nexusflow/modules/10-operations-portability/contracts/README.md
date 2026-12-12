# F10 contracts ownership path

Historical feature ownership directory named by **F10-T01**. Authoritative Python
models and Protocols live in the import package
`nexusflow.modules.operations_portability` (`types.py`, fake-port adapters).

This tree does **not** introduce a second importable Python package (feature
numbers are not valid module names). It freezes:

- explicit **F10-A01–A05** mapping against shared [C10](../../../../specs/001-nexus-flow-designer/contracts.md)
- JSON fixtures for positive / invalid / authorization-style rejects
- recovery-responsibility fixtures (definitions, artifacts, tasks, activations, pinned work)

No provisioning APIs, Azure SDK bindings, or infrastructure manifests belong here.

| Artifact | Role |
| --- | --- |
| [mapping.md](mapping.md) | Scenario → type / Protocol / fixture map |
| [fixtures/](fixtures/) | Deterministic contract fixtures |
| `nexusflow.modules.operations_portability.types` | Authoritative frozen models |
| [ADR 0072](../../../../docs/decisions/0072-operations-portability-contracts.md) | Placement/admission/drain freeze |
| [ADR 0084](../../../../docs/decisions/0084-operations-diagnostics-telemetry.md) | Diagnostics / telemetry ports |
