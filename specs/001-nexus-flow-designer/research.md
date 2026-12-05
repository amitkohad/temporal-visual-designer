# Decisions, assumptions and required clarifications

## Confirmed requirements

Nexus Flow Designer is the product; Temporal is the engine. Standalone business-user Designer, task portal and Admin. Shared services first, organization-specific Dev/UAT/Prod. Entra identity. Python authored externally and imported via Admin. Built-in version control. Whole-project exports and project-wide activation. Business users operate Dev/UAT; production support operates Prod. Optional external change number/approval uploads; no in-tool change process. Basic Designer debugging. Configurable connectors and first-release human tasks.

## Proposed defaults requiring review, not invented user commitments

| Decision | Proposed default | Gate |
|---|---|---|
| Entra tenancy | Support explicit directory-to-organization bindings; design for customer-owned directories | Confirm single vs multiple directories before production identity adapter |
| Approval rules | Any-one, all, sequential and conditional; quorum later | Confirm quorum before final rule schema freeze |
| Group membership | Snapshot assignment, fresh action authorization, audited reassignment | Confirm leaver/access revocation expectations |
| Cross-organization packages | Reject initially | Explicit product policy before enabling transfer |
| Revision model | Linear append-only revisions with optimistic concurrency | Collaborative branching/merging outside initial release |
| Activity trust | Destination publisher approval required for new executable digest | Business project import cannot grant code publication |
| Connectors | Generic HTTP, email, external notification first | Named ERP/CRM connectors need separate requirements |
| Debug scope | Step-over ready invocation, inspect, continue/cancel; no variable edits | Advanced stepping is later |

## Technical research to complete before implementation

1. Select API/browser/runtime stack, Temporal SDK versions, graph/form libraries and expression engine after reviewing licensing, accessibility, security and repository dependency policy.
2. Choose Python bundle build/distribution format and supported Python range; define offline dependency resolution and OS/architecture compatibility.
3. Prove interpreter replay/version coexistence, durable permits and approval outbox recovery with a real Temporal worker.
4. Define canonical package digest encoding, signature/trust policy, size limits and artifact provenance.
5. Specify transaction/outbox routing for activation, schedules, webhooks and start retries.
6. Agree target organizations, workflow rates, wait durations, payload sizes, task volume, RPO/RTO, retention and residency. Do not substitute arbitrary performance targets.
7. Determine Entra group resolution permissions/consent and identity provisioning/offboarding.

## Process reference

GitHub Spec Kit: https://github.com/github/spec-kit (consulted 2026-10-23). Adopt its specification/plan/tasks separation and contract-first traceability. CLI installation and agent integration are not part of this documentation-only request. The project begins with authored specification artifacts and a project constitution. Implementation and toolchain setup will follow specification approval.

## Implementation decisions — 2026-10-23

User-selected stack: Python backend/contracts/Temporal workers and React browser UI. Foundation tooling is uv, Pydantic 2, JSON Schema 2020-12, jsonschema, pytest, Ruff, mypy and Hatchling; resolved versions are in uv.lock. See [ADR 0001](../../docs/decisions/0001-foundation.md). C01/C02/C03/C06 foundation shapes are implemented; the broader contract set and adapter-specific decisions remain open. Scope includes isolated checks and composition boundaries, not UI or real orchestration.

Runtime proof uses Temporal Python SDK 1.34.0, immutable proof.v1 plans and sandbox/replay tests. See [ADR 0002](../../docs/decisions/0002-runtime-proof.md). Production interpreter and adapter decisions remain separate.

Temporal start dispatch decision (2026-10-24): permanent private dispatch claims/receipts bind the original plan and destination; ambiguous claims reconcile against run-pinned Temporal start history without automatically resending. Actual local server acceptance verifies completed-run lost-ack recovery. See [ADR 0010](../../docs/decisions/0010-temporal-start-dispatch.md). Unverified claims require future operator recovery; full production identity/activation and transactional retention remain open.

Project activation decision (2026-10-24): target-local releases use one atomic project pointer and idempotent operation/audit receipts; starts resolve immutable snapshots. Exact catalog, interpreter and explicit configuration/capability ports gate activation/rollback. Release/artifact holds are conservative across separate local databases; distributed coordination and cleanup are unresolved production gates. See [ADR 0011](../../docs/decisions/0011-project-activation.md).

Application API decision (2026-10-24): FastAPI/Uvicorn host explicit authenticated module composition, typed transport views and guarded OpenAPI. Scoped HTTP requests use existing identity/domain rules; runtime clients follow registry-owned placement. No default fake production providers or automatic bootstrap are supplied. See [ADR 0012](../../docs/decisions/0012-application-api.md) and the locked dependency/test commands in the API implementation record.

Local launcher decision (2026-10-24): separate opt-in `local-demo` composition owns synthetic signing material, Dev-only grants, real local stores and a loopback disk-backed Temporal proof worker. Persistent destination/journal checks and an installation lock guard restart. Production composition remains explicit. See [ADR 0013](../../docs/decisions/0013-local-launcher.md).

Identity decisions: explicit per-organization directory binding, allowlisted user/workload clients, fresh injected group resolution, scoped server grants and local SQLite provider. No live tenant or production database topology is assumed. See [ADR 0003](../../docs/decisions/0003-identity-environments.md).

Authoring validation decisions: offline descriptor-backed checks, structured joins, project-local reusable references and versioned variable bindings with conservative schema/availability proof. The proof runtime rejects bindings pending execution support. General expression and form contracts remain open. See [ADR 0005](../../docs/decisions/0005-authoring-validation.md).

Activity intake decision: ZIP with manifest 0.1 and preassembled pure-Python source/vendored dependencies; offline validation, bounded in-memory staging and atomic local SQLite storage. See [ADR 0007](../../docs/decisions/0007-activity-bundle-intake.md). Production build/provenance, worker sandbox/resource policy and full capability checks remain explicit future gates.

Catalog decision: immutable scoped snapshots, mandatory publication capability provider, monotonic generation-checked lifecycle, internal usage holds and permanent version reservations. Palette queries read metadata only and paginate in SQL. See [ADR 0008](../../docs/decisions/0008-activity-catalog.md). Preassembled intake has no build runner; catalog acceptance uses capability fakes. Actual sandbox/worker dispatch and release/run retention orchestration remain separate gates.


## HTTP connection metadata decision

[ADR 0049](../../docs/decisions/0049-http-connection-registry.md) freezes the fixed HTTP 1.0.0 registry subset: HTTPS DNS origins, opaque reference labels, immutable scoped revisions and metadata-only administrator APIs through an explicit host port. It performs no DNS or secret resolution. Execution-time private/metadata IP policy, redirects, worker authorization, connection bindings, HTTP/email/notification transports and mock semantics remain separate affected decision gates.


## HTTP destination policy decision

[ADR 0050](../../docs/decisions/0050-http-destination-preflight.md) selects the first isolated worker preflight: exact HTTPS origins, fresh scoped worker authorization, pinned immutable revisions, bounded A-only resolution and a conservative public IPv4 allow policy with explicit special-use/platform exclusions. Redirects recheck all gates and preserve operation identity. Live resolver/transport enforcement, credential scope across origins, private/IPv6 support and delivery semantics remain affected gates.

## HTTP wire transport decision

[ADR 0051](../../docs/decisions/0051-http-pinned-transport.md) selects direct
numeric-IP asyncio TLS streams and an explicit runtime h11 dependency for bounded
HTTP/1.1 parsing. The first adapter is credential-free and makes one attempt;
redirects return for fresh preflight, and errors after writing conservatively
retain delivery uncertainty. System A-record lookup remains bounded at its async
boundary even though underlying OS work may continue after cancellation.
Fresh-authorized orchestration, secrets, redaction, retries, real public egress,
private/IPv6 policy and workflow/UI registration remain separate affected gates.

## Credential-free attempt coordination decision

[ADR 0052](../../docs/decisions/0052-http-attempt-execution.md) composes the scoped
registry, planner and pinned sender through an internal one-attempt executor.
Secret references fail before DNS. Fresh permission/integrity checks run after
DNS and again in a synchronous post-TLS pre-write guard, reducing authorization
gaps without claiming atomic revocation of network effects. Strict snapshots,
private provider results, outer deadlines and conservative delivery uncertainty
remain independent of future durable retry, secret-aware invocation and Temporal
activity registration. Public providers, credentials, redaction/mapping and
workflow/Designer integration remain separate affected gates.

## Deterministic Dev HTTP mock decision

[ADR 0053](../../docs/decisions/0053-dev-http-mocks.md) selects an explicitly
separate digest-pinned mock executor and bounded immutable static fixture catalog.
Fresh trusted policy provides Dev eligibility and worker permission; the existing
environment routing model lacks an authoritative kind field, so no name-based
classification or default host grant is introduced. Fixtures never fall back to
real delivery and do not simulate remote deduplication or uncertain effects.
Persistent fixture history/package/admin support, live environment discovery,
HTTP/email/notification descriptors, other mocks, secrets and workflow/Designer
wiring remain affected gates. Built-in connector descriptors need artifact and
capability semantics beyond the current executable Python bundle catalog.

## HTTP JSON activity contract decision

[ADR 0054](../../docs/decisions/0054-http-json-activity.md) introduces typed HTTP
JSON business input and explicit live/mock mapping with status-only output. Scope
and operation identity stay in trusted context. The pure descriptor uses a
content-addressed metadata artifact and declares an unregistered capability;
it is intentionally absent from the executable Python resolver. Literal offline
authoring can validate it, but project publication remains blocked. Ref-free
portable schemas and backend JSON/path bounds accommodate current validator
limits; general bindings, executable capability publication, response mappings,
credentials and runtime/Designer wiring remain affected gates.

## Temporal HTTP mock worker decision

[ADR 0055](../../docs/decisions/0055-temporal-http-mocks.md) uses the proof's
existing generic activity dispatch on an explicitly composed mock-only worker.
Validate actual SDK context and derive an Identifier-safe operation hash including
Temporal run identity; the legacy workflow/node string is insufficient for HTTP
identity and remains only a consistency check. Direct mock workflows can execute
and replay without changing the Python artifact/package model. Live dispatch
waits for durable effect recovery; executable built-in publication and default
host integration remain separate gates. Existing no-heartbeat proof scheduling
also limits cancellation to durable workflow cancellation plus bounded mock
lookup quiescence, not immediate worker interruption.

## Persistent HTTP mock fixture decision

[ADR 0056](../../docs/decisions/0056-persistent-http-mocks.md) preserves static
scenario identity in a private immutable SQLite store, avoiding a separate digest
scheme for persistent mocks. Immediate write transactions serialize scoped quotas
and idempotent retries across repository instances. Runtime reads use an off-loop
adapter and fresh executor authorization; persistence itself does not establish
Dev placement. The private local file contains synthetic fixture data in plaintext.
Cloud storage operations, public fixture management and package transfer remain
separate decisions rather than inferred capabilities of this adapter.

## Dev HTTP JSON fixture administration decision

[ADR 0057](../../docs/decisions/0057-http-mock-admin.md) adds an explicitly enabled
signed administrator API instead of exposing the private persisted fixture format.
Use bounded JSON object authoring and metadata-only output with immutable route
keys. Require both fresh existing `connection.manage` permission and trusted host
Dev eligibility; environment naming alone is insufficient and UAT/Prod stay
forbidden. Private GET content validation is distinct from metadata-only database
access. No connection existence check is required for preparing a synthetic
fixture, and fixture administration does not grant worker execution capability.

## HTTP mock fixture discovery decision

[ADR 0058](../../docs/decisions/0058-http-mock-listing.md) uses bounded lexical
keyset pagination over immutable connection/revision keys. Paired cursors avoid
offset scans and are scoped by fresh administrator/Dev authorization, not by
cursor secrecy. Discovery validates metadata shape and sizes without decoding
private documents; it does not replace verified exact reads or execution checks.
Concurrent page requests are not a frozen export snapshot. No numeric version
sorting, total-count or unbounded body enumeration is introduced.

## Local-demo fixture administration decision

[ADR 0059](../../docs/decisions/0059-local-mock-fixtures.md) makes fixture
administration explicitly usable in the local host with persistent Dev storage.
The enable command installs the existing synthetic administrator role once;
retries/startup preserve revocation and never restore membership or author rights.
Read-only recovery checks must observe WAL schema changes before any writable
provider can run schema creation. SQLite immutable mode is unsuitable for that
check because it ignores WAL; locking sidecars are not immutable fixture data.
Worker registration and built-in publication remain separate implementation gates.

## Persistent mock worker decision

[ADR 0060](../../docs/decisions/0060-persistent-mock-worker.md) composes existing
Dev mock components over an existing read-only SQLite store instead of copying
fixtures into worker startup memory. Fresh queries see later immutable admin
revisions while retaining digest and permission checks. Shared effective-schema
validation includes physical column order because administrative inserts use a
canonical positional layout. The host owns worker lifecycle and trusted Dev
classification; this factory grants no authorization and is not default launcher
registration or executable activity publication.

## Email text activity contract decision

[ADR 0061](../../docs/decisions/0061-email-activity-contracts.md) introduces a
separate email descriptor before transport or secret integration. Use a documented
bounded mailbox subset and fixed private preparation errors, with canonical
domains and independent recipient/message snapshots. Portable absolute-end guards
reject trailing header newlines and malformed pins. Submission acceptance is a
future contract and does not mean delivery. Descriptor metadata stays outside the
executable Python catalog; email sender policy, provider effects and durable retry
ambiguity remain separate decisions.

## Email connection metadata decision

[ADR 0062](../../docs/decisions/0062-email-connections.md) introduces a separate
email-specific registry/port rather than widening the existing HTTP request and
metadata contracts. SMTP TLS settings, canonical sender and exact recipient
domains are immutable private definitions, with public identity/digest/audit
metadata only. Named-column inserts avoid physical-order coupling; bounded SQL
guards precede metadata materialization. Opaque secret references are stored,
never resolved. Runtime sender/recipient/egress policy and delivery remain future
worker concerns rather than inferred from successful configuration storage.

## Email envelope preflight decision

[ADR 0063](../../docs/decisions/0063-email-preflight.md) separates trusted sender
and connection policy from business message data before introducing a transport.
Fresh resource-bound worker authorization surrounds an off-loop private read;
independent canonical record/message snapshots prevent cross-scope or mutation
substitution. Exact recipient-domain policy includes Cc/Bcc with no suffix grants.
Preflight cannot authorize later network effects by possession of its result:
destination/secret controls and fresh send-boundary checks remain future work.

## Email MIME decision

[ADR 0064](../../docs/decisions/0064-email-mime.md) selects a pure stdlib MIME
encoder between preflight and future delivery. Explicit SMTP policy, base64 text,
private Bcc envelope recipients and bounded wire validation avoid implicit
SMTPUTF8 requirements. Trusted persisted time replaces ambient clock access;
context-derived identity is separate from byte integrity and future durable
effect binding. No transport or sending permit is inferred from encoded bytes.

## Secret-aware live HTTP JSON decision

[ADR 0065](../../docs/decisions/0065-http-secret-resolution.md) introduces an
explicit `SecretResolver` and authorized planner/executor without weakening the
credential-free path. Opaque connection `secret_reference` labels resolve to
Bearer credentials only inside authorized workers; pinned transport may emit a
single Authorization header. [ADR 0066](../../docs/decisions/0066-temporal-live-http.md)
registers opt-in dual-mode proof dispatch and local-demo `enable-live-http`.
File-backed local secrets are not production Key Vault; controlled TLS is not
public egress; built-in publication and F04-T007 custom Python isolation remain
separate gates.

## HTTP auth_kind / OAuth metadata decision

[ADR 0074](../../docs/decisions/0074-http-auth-connection-kinds.md) adds explicit
1.1.0 connection kinds (`none`, `auth_header`, `oauth`) without rewriting 1.0.0
digests. OAuth fields are private metadata; local-demo still resolves a pre-stored
Bearer/Basic access token rather than calling Entra. Mock remains the Dev default;
live stays opt-in.
