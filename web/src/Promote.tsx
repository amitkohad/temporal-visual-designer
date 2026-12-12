/**
 * Package promote surface (F09-T03 / T05b React slice): Dev export → UAT
 * validate/stage → materialize → activate against existing signed APIs.
 *
 * Composition contract:
 * - connection — optional App session reuse (org/token; source env defaults)
 * - sourceClient / targetClient — injected PackageClient for tests
 * - releaseClient — injected ReleaseClient for UAT activation tests
 * - configurationClient — injected ConfigurationClient for destination prep
 * - bindingClient — injected BindingClient for optional activate pin prep
 * - transferClient — injected source-environment TransferClient
 * - onClose — return to prior Dev-loop view
 *
 * Staging alone does not activate. Secure transfer stages the target only.
 * Local-demo has no UAT grant by default.
 * Destination configuration and BindingRevision list/put require connection.manage.
 */
import { createElement, useEffect, useRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import {
  createBindingClient,
  type BindingClient,
  type BindingRevisionMetadata,
} from "./binding-api";
import {
  createConfigurationClient,
  type ConfigurationClient,
  type ConfigurationMetadata,
} from "./configuration-api";
import {
  createPackageClient,
  downloadPackageBytes,
  type ExportedPackage,
  type MaterializationReceipt,
  type PackageClient,
  type PackageImportMetadata,
  type PackageManifest,
} from "./package-api";
import {
  createReleaseClient,
  type ProjectActivation,
  type ReleaseClient,
} from "./release-api";
import {
  createTransferClient,
  type SecurePackageTransferReceipt,
  type TransferClient,
} from "./transfer-api";
import {
  ProjectApiError,
  type JsonObject,
  type ProjectConnection,
} from "./project-api";
import "./promote.css";
import "./tokens.css";

export interface PromoteProps {
  onClose: () => void;
  connection?: ProjectConnection;
  sourceClient?: PackageClient;
  targetClient?: PackageClient;
  /** Target-environment release client (activate / getActivation). */
  releaseClient?: ReleaseClient;
  /** Source-environment release client (lookup active Dev release). */
  sourceReleaseClient?: ReleaseClient;
  /** Target-environment destination configuration client. */
  configurationClient?: ConfigurationClient;
  /** Target-environment BindingRevision client (optional activate pin). */
  bindingClient?: BindingClient;
  /** Source-environment secure transfer client. */
  transferClient?: TransferClient;
}

type Session = {
  organizationId: string;
  token: string;
  sourceEnvironmentId: string;
  targetEnvironmentId: string;
  source: PackageClient;
  target: PackageClient;
  release: ReleaseClient;
  sourceRelease: ReleaseClient;
  configurations: ConfigurationClient;
  bindings: BindingClient;
  transfers: TransferClient;
};

const failureMessages: Record<string, string> = {
  invalid_request:
    "Check identifiers, ZIP size (≤6 MiB HTTP upload), configuration JSON (≤32 KiB object), binding mappings, and revision IDs, then retry.",
  unauthorized: "The token was rejected. Mint a fresh bearer token.",
  forbidden:
    "This identity lacks package.export/import/activate or connection.manage in the selected environment. Local-demo grants business_author on Dev only; UAT package rights, secure transfer, and configuration/binding administration need explicit grants.",
  not_found:
    "That project, release, staged import, transfer, configuration, binding, or materialization was not found in this environment.",
  conflict:
    "Operation identity, transfer/configuration/binding revision immutability, or expected revision conflicts. Reuse the same IDs for exact retries, or choose a new ID.",
  unavailable:
    "The host or readiness/configuration/binding/transfer provider is unavailable. Confirm serve is running and destination stores are wired.",
  invalid_response: "The host returned an unexpected response.",
};

function messageFor(error: unknown): string {
  if (error instanceof ProjectApiError)
    return failureMessages[error.code] ?? failureMessages.unavailable;
  if (error instanceof Error && error.message) return error.message;
  return failureMessages.unavailable;
}

function newOperationId(prefix: string): string {
  const stamp = Date.now().toString(36);
  const random = Math.random().toString(36).slice(2, 8);
  return `${prefix}-${stamp}-${random}`;
}

export default function Promote({
  onClose,
  connection,
  sourceClient: injectedSource,
  targetClient: injectedTarget,
  releaseClient: injectedRelease,
  sourceReleaseClient: injectedSourceRelease,
  configurationClient: injectedConfigurations,
  bindingClient: injectedBindings,
  transferClient: injectedTransfers,
}: PromoteProps) {
  const [organizationId, setOrganizationId] = useState(
    connection?.organizationId ?? "local-demo",
  );
  const [sourceEnvironmentId, setSourceEnvironmentId] = useState(
    connection?.environmentId === "uat" || connection?.environmentId === "prod"
      ? "dev"
      : (connection?.environmentId ?? "dev"),
  );
  const [targetEnvironmentId, setTargetEnvironmentId] = useState("uat");
  const [token, setToken] = useState(connection?.token ?? "");
  const [session, setSession] = useState<Session | null>(null);

  const [projectId, setProjectId] = useState("welcome");
  const [releaseId, setReleaseId] = useState("");
  const [sourceActivation, setSourceActivation] =
    useState<ProjectActivation | null>(null);
  const [exported, setExported] = useState<ExportedPackage | null>(null);

  const [importOperationId, setImportOperationId] = useState(() =>
    newOperationId("uat-import"),
  );
  const [validated, setValidated] = useState<PackageManifest | null>(null);
  const [staged, setStaged] = useState<PackageImportMetadata | null>(null);
  const [imports, setImports] = useState<PackageImportMetadata[]>([]);

  const [materializeOperationId, setMaterializeOperationId] = useState(() =>
    newOperationId("uat-materialize"),
  );
  const [configurationRevision, setConfigurationRevision] =
    useState("local-v1");
  const [configurations, setConfigurations] = useState<ConfigurationMetadata[]>(
    [],
  );
  const [configurationStatus, setConfigurationStatus] = useState("");
  const [newConfigurationRevision, setNewConfigurationRevision] = useState(() =>
    newOperationId("uat-config"),
  );
  const [configurationValuesJson, setConfigurationValuesJson] = useState("{}");
  const [expectedProjectRevision, setExpectedProjectRevision] = useState("0");
  const [materialized, setMaterialized] =
    useState<MaterializationReceipt | null>(null);
  const [targetActivation, setTargetActivation] =
    useState<ProjectActivation | null>(null);
  const [activateOperationId, setActivateOperationId] = useState(() =>
    newOperationId("uat-activate"),
  );
  const [bindingRevisionId, setBindingRevisionId] = useState("");
  const [bindings, setBindings] = useState<BindingRevisionMetadata[]>([]);
  const [bindingStatus, setBindingStatus] = useState("");
  const [newBindingRevision, setNewBindingRevision] = useState(() =>
    newOperationId("uat-bind"),
  );
  const [bindingConnectionsJson, setBindingConnectionsJson] = useState("[]");
  const [transferOperationId, setTransferOperationId] = useState(() =>
    newOperationId("xfer"),
  );
  const [transferTargetOperationId, setTransferTargetOperationId] = useState(
    () => newOperationId("uat-from-xfer"),
  );
  const [transferReceipt, setTransferReceipt] =
    useState<SecurePackageTransferReceipt | null>(null);

  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!connection) return;
    void connectWith(
      {
        organizationId: connection.organizationId,
        token: connection.token,
        sourceEnvironmentId:
          connection.environmentId === "uat" ||
          connection.environmentId === "prod"
            ? "dev"
            : connection.environmentId,
        targetEnvironmentId: "uat",
      },
      injectedSource,
      injectedTarget,
      injectedRelease,
      injectedSourceRelease,
      injectedConfigurations,
      injectedBindings,
      injectedTransfers,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps -- cold mount from App session
  }, []);

  function begin(): boolean {
    if (busyRef.current) return false;
    busyRef.current = true;
    setBusy(true);
    setError("");
    return true;
  }

  function end(): void {
    busyRef.current = false;
    setBusy(false);
  }

  async function refreshImports(client: PackageClient) {
    const page = await client.listImports(50);
    setImports(page.items);
    return page.items;
  }

  async function refreshConfigurations(
    client: ConfigurationClient,
    project: string,
  ): Promise<ConfigurationMetadata[]> {
    try {
      const page = await client.listConfigurations(project, 50);
      setConfigurations(page.items);
      setConfigurationStatus(
        page.items.length === 0
          ? "No stored destination configurations for this project. local-v1 remains available for local-demo readiness without a listed revision."
          : `Loaded ${page.items.length} destination configuration revision${page.items.length === 1 ? "" : "s"}.`,
      );
      return page.items;
    } catch (err) {
      setConfigurations([]);
      if (err instanceof ProjectApiError && err.code === "forbidden") {
        setConfigurationStatus(
          "Configuration list denied — connection.manage (organization_administrator) is required. Materialize may still use local-v1 or a known revision ID.",
        );
      } else if (err instanceof ProjectApiError && err.code === "unavailable") {
        setConfigurationStatus(
          "Configuration store unavailable on this host. Keep typing a revision (local-v1 for local-demo) or wire SQLiteConfigurationRepository.",
        );
      } else {
        setConfigurationStatus(messageFor(err));
      }
      return [];
    }
  }

  async function refreshBindings(
    client: BindingClient,
    project: string,
  ): Promise<BindingRevisionMetadata[]> {
    try {
      const page = await client.listBindings(project, 50);
      setBindings(page.items);
      setBindingStatus(
        page.items.length === 0
          ? "No stored BindingRevisions for this project. Activate may omit the pin (legacy) or use a revision you put first."
          : `Loaded ${page.items.length} BindingRevision${page.items.length === 1 ? "" : "s"}.`,
      );
      return page.items;
    } catch (err) {
      setBindings([]);
      if (err instanceof ProjectApiError && err.code === "forbidden") {
        setBindingStatus(
          "Binding list denied — connection.manage (organization_administrator) is required. Activate may still omit the optional pin.",
        );
      } else if (err instanceof ProjectApiError && err.code === "unavailable") {
        setBindingStatus(
          "Binding store unavailable on this host. Leave the pin empty or wire SQLiteBindingRepository.",
        );
      } else {
        setBindingStatus(messageFor(err));
      }
      return [];
    }
  }

  async function connectWith(
    next: {
      organizationId: string;
      token: string;
      sourceEnvironmentId: string;
      targetEnvironmentId: string;
    },
    sourceOverride?: PackageClient,
    targetOverride?: PackageClient,
    releaseOverride?: ReleaseClient,
    sourceReleaseOverride?: ReleaseClient,
    configurationOverride?: ConfigurationClient,
    bindingOverride?: BindingClient,
    transferOverride?: TransferClient,
  ) {
    if (!begin()) return;
    try {
      const sourceConnection: ProjectConnection = {
        organizationId: next.organizationId,
        environmentId: next.sourceEnvironmentId,
        token: next.token,
      };
      const targetConnection: ProjectConnection = {
        organizationId: next.organizationId,
        environmentId: next.targetEnvironmentId,
        token: next.token,
      };
      const source =
        sourceOverride ??
        injectedSource ??
        createPackageClient(sourceConnection);
      const target =
        targetOverride ??
        injectedTarget ??
        createPackageClient(targetConnection);
      const release =
        releaseOverride ??
        injectedRelease ??
        createReleaseClient(targetConnection);
      const sourceRelease =
        sourceReleaseOverride ??
        injectedSourceRelease ??
        createReleaseClient(sourceConnection);
      const configurationsClient =
        configurationOverride ??
        injectedConfigurations ??
        createConfigurationClient(targetConnection);
      const bindingsClient =
        bindingOverride ??
        injectedBindings ??
        createBindingClient(targetConnection);
      const transfersClient =
        transferOverride ??
        injectedTransfers ??
        createTransferClient(sourceConnection);
      let listed: PackageImportMetadata[] = [];
      try {
        listed = await refreshImports(target);
      } catch (err) {
        // Source export/transfer may still work when UAT grant is missing.
        if (
          err instanceof ProjectApiError &&
          (err.code === "forbidden" || err.code === "unauthorized")
        ) {
          setImports([]);
          setConfigurations([]);
          setConfigurationStatus("");
          setBindings([]);
          setBindingStatus("");
          setTransferReceipt(null);
          setSession({
            ...next,
            source,
            target,
            release,
            sourceRelease,
            configurations: configurationsClient,
            bindings: bindingsClient,
            transfers: transfersClient,
          });
          setError(
            `Connected source ${next.sourceEnvironmentId}, but target ${next.targetEnvironmentId} denied package.import. Grant business_author on UAT (local-demo is Dev-only by default), then reconnect. ${messageFor(err)}`,
          );
          return;
        }
        throw err;
      }
      setSession({
        ...next,
        source,
        target,
        release,
        sourceRelease,
        configurations: configurationsClient,
        bindings: bindingsClient,
        transfers: transfersClient,
      });
      const project = projectId.trim() || "welcome";
      await refreshConfigurations(configurationsClient, project);
      await refreshBindings(bindingsClient, project);
      setNotice(
        listed.length === 0
          ? `Connected. Export from ${next.sourceEnvironmentId}, then secure-transfer or stage into ${next.targetEnvironmentId}. Staging/transfer does not activate.`
          : `Connected. ${listed.length} staged import${listed.length === 1 ? "" : "s"} in ${next.targetEnvironmentId}.`,
      );
    } catch (err) {
      setSession(null);
      setImports([]);
      setConfigurations([]);
      setConfigurationStatus("");
      setBindings([]);
      setBindingStatus("");
      setTransferReceipt(null);
      setError(messageFor(err));
    } finally {
      end();
    }
  }

  async function connect(event: React.FormEvent) {
    event.preventDefault();
    await connectWith({
      organizationId: organizationId.trim(),
      token: token.trim(),
      sourceEnvironmentId: sourceEnvironmentId.trim(),
      targetEnvironmentId: targetEnvironmentId.trim(),
    });
  }

  async function lookupSourceRelease() {
    if (!session) return;
    if (!begin()) return;
    try {
      const activation = await session.sourceRelease.getActivation(
        projectId.trim(),
      );
      setSourceActivation(activation);
      if (activation.release_id) {
        setReleaseId(activation.release_id);
        setNotice(
          `Source activation revision ${activation.revision} points at release ${activation.release_id}.`,
        );
      } else {
        setNotice(
          "Source project has no active release. Publish and activate in Dev first, or enter a release ID.",
        );
      }
    } catch (err) {
      setError(messageFor(err));
    } finally {
      end();
    }
  }

  async function onExport() {
    if (!session) return;
    if (!begin()) return;
    try {
      const next = await session.source.exportPackage(
        projectId.trim(),
        releaseId.trim(),
      );
      setExported(next);
      setValidated(null);
      setStaged(null);
      setMaterialized(null);
      setNotice(
        `Exported ${next.filename}${next.digest ? ` (${next.digest})` : ""}. Download or stage into ${session.targetEnvironmentId}.`,
      );
    } catch (err) {
      setError(messageFor(err));
    } finally {
      end();
    }
  }

  function onDownload() {
    if (!exported) return;
    downloadPackageBytes(exported);
    setNotice(
      "Download started for nexus-flow-project.zip (private blob URL).",
    );
  }

  async function onPickFile(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (file.size < 1 || file.size > 6 * 1024 * 1024) {
      setError("ZIP must be between 1 byte and 6 MiB for HTTP upload.");
      return;
    }
    try {
      const bytes = await file.arrayBuffer();
      setExported({
        bytes,
        digest: null,
        filename: file.name || "nexus-flow-project.zip",
      });
      setValidated(null);
      setStaged(null);
      setMaterialized(null);
      setNotice(`Loaded ${file.name} (${file.size} bytes) for validate/stage.`);
    } catch {
      setError(failureMessages.invalid_request);
    }
  }

  async function onValidate() {
    if (!session || !exported) return;
    if (!begin()) return;
    try {
      const manifest = await session.target.validatePackage(exported.bytes);
      setValidated(manifest);
      setNotice(
        `Validated ${manifest.project_id} release ${manifest.release_id} (digest ${manifest.package_digest}). No storage or activation occurred.`,
      );
    } catch (err) {
      setError(messageFor(err));
    } finally {
      end();
    }
  }

  async function onStage() {
    if (!session || !exported) return;
    if (!begin()) return;
    try {
      const receipt = await session.target.stageImport(
        importOperationId.trim(),
        exported.bytes,
      );
      setStaged(receipt);
      setMaterialized(null);
      await refreshImports(session.target);
      setNotice(
        `Staged import ${receipt.operation_id} revision ${receipt.revision}. Materialize separately; activation remains unchanged.`,
      );
    } catch (err) {
      setError(messageFor(err));
    } finally {
      end();
    }
  }

  async function onTransfer() {
    if (!session) return;
    if (!begin()) return;
    try {
      let manifest = validated;
      if (!manifest) {
        if (!exported) throw new ProjectApiError("invalid_request");
        manifest = await session.target.validatePackage(exported.bytes);
        setValidated(manifest);
      }
      if (
        manifest.project_id !== projectId.trim() ||
        (releaseId.trim() && manifest.release_id !== releaseId.trim())
      )
        throw new ProjectApiError("invalid_request");
      if (!releaseId.trim()) setReleaseId(manifest.release_id);
      const receipt = await session.transfers.transfer({
        operationId: transferOperationId.trim(),
        projectId: manifest.project_id,
        releaseId: manifest.release_id,
        packageDigest: manifest.package_digest,
        sourceRevision: manifest.source_revision,
        targetOperationId: transferTargetOperationId.trim(),
        targetEnvironmentId: session.targetEnvironmentId,
      });
      setTransferReceipt(receipt);
      setImportOperationId(receipt.target_operation_id);
      setMaterialized(null);
      try {
        const stagedImport = await session.target.getImport(
          receipt.target_operation_id,
        );
        setStaged(stagedImport);
        await refreshImports(session.target);
      } catch {
        setStaged(null);
      }
      setTransferOperationId(newOperationId("xfer"));
      setNotice(
        `Secure transfer ${receipt.operation_id} staged ${receipt.target_operation_id} in ${receipt.target_environment_id} (import revision ${receipt.target_import_revision}). Transfer does not activate — materialize explicitly next.`,
      );
    } catch (err) {
      if (err instanceof ProjectApiError && err.code === "forbidden") {
        setError(
          `Secure transfer denied. Need package.export on ${session.sourceEnvironmentId} and package.import on ${session.targetEnvironmentId}. ${messageFor(err)}`,
        );
      } else if (
        err instanceof ProjectApiError &&
        err.code === "invalid_request" &&
        !exported &&
        !validated
      ) {
        setError(
          "Export or validate a package first so digest and source revision are known, then retry transfer.",
        );
      } else {
        setError(messageFor(err));
      }
    } finally {
      end();
    }
  }

  async function onMaterialize() {
    if (!session || !staged) return;
    if (!begin()) return;
    try {
      const expected = Number(expectedProjectRevision);
      if (!Number.isSafeInteger(expected) || expected < 0)
        throw new ProjectApiError("invalid_request");
      const receipt = await session.target.materialize(staged.operation_id, {
        operationId: materializeOperationId.trim(),
        expectedProjectRevision: expected,
        configurationRevision: configurationRevision.trim(),
      });
      setMaterialized(receipt);
      setNotice(
        `Materialized destination release ${receipt.release_id} at project revision ${receipt.revision}. Activate explicitly next.`,
      );
    } catch (err) {
      setError(messageFor(err));
    } finally {
      end();
    }
  }

  async function onActivate() {
    if (!session || !materialized) return;
    if (!begin()) return;
    try {
      const current = await session.release.getActivation(
        materialized.project_id,
      );
      setTargetActivation(current);
      const pin = bindingRevisionId.trim();
      const next = await session.release.activate(materialized.project_id, {
        releaseId: materialized.release_id,
        configurationRevision: materialized.configuration_revision,
        operationId: activateOperationId.trim(),
        expectedRevision: current.revision,
        runtimeVersion: "proof.v1",
        action: "activate",
        ...(pin ? { bindingRevisionId: pin } : {}),
      });
      setTargetActivation(next);
      setNotice(
        pin
          ? `Activated ${next.release_id} in ${session.targetEnvironmentId} (activation revision ${next.revision}) pinned to BindingRevision ${pin}.`
          : `Activated ${next.release_id} in ${session.targetEnvironmentId} (activation revision ${next.revision}). New starts use this release.`,
      );
    } catch (err) {
      setError(messageFor(err));
    } finally {
      end();
    }
  }

  async function onRefreshBindings() {
    if (!session) return;
    if (!begin()) return;
    try {
      await refreshBindings(session.bindings, projectId.trim());
      setNotice(
        `Refreshed BindingRevisions for ${projectId.trim()} in ${session.targetEnvironmentId}.`,
      );
    } catch (err) {
      setError(messageFor(err));
    } finally {
      end();
    }
  }

  function selectBinding(item: BindingRevisionMetadata) {
    setBindingRevisionId(item.binding_revision);
    setNotice(
      `Selected BindingRevision ${item.binding_revision} (sequence ${item.revision}) for optional activate pin.`,
    );
  }

  async function onPutBinding() {
    if (!session) return;
    if (!begin()) return;
    try {
      let connections: unknown;
      try {
        connections = JSON.parse(bindingConnectionsJson);
        if (!Array.isArray(connections)) throw new Error();
      } catch {
        throw new ProjectApiError("invalid_request");
      }
      const created = await session.bindings.putBinding(
        projectId.trim(),
        newBindingRevision.trim(),
        { connections: connections as never },
      );
      setBindingRevisionId(created.binding_revision);
      await refreshBindings(session.bindings, projectId.trim());
      setNotice(
        `Stored BindingRevision ${created.binding_revision} (digest ${created.bindings_digest}). Secret references only — never secret values.`,
      );
      setNewBindingRevision(newOperationId("uat-bind"));
    } catch (err) {
      if (err instanceof ProjectApiError && err.code === "forbidden") {
        setError(
          `Binding put denied. Grant organization_administrator (connection.manage) on ${session.targetEnvironmentId}, then retry. ${messageFor(err)}`,
        );
      } else {
        setError(messageFor(err));
      }
    } finally {
      end();
    }
  }

  async function selectStaged(item: PackageImportMetadata) {
    if (!session) return;
    if (!begin()) return;
    try {
      const detail = await session.target.getImport(item.operation_id);
      setStaged(detail);
      setImportOperationId(detail.operation_id);
      setMaterialized(null);
      setNotice(
        `Selected staged import ${detail.operation_id} for project ${detail.project_id}.`,
      );
    } catch (err) {
      setError(messageFor(err));
    } finally {
      end();
    }
  }

  async function onRefreshConfigurations() {
    if (!session) return;
    if (!begin()) return;
    try {
      await refreshConfigurations(session.configurations, projectId.trim());
      setNotice(
        `Refreshed destination configurations for ${projectId.trim()} in ${session.targetEnvironmentId}.`,
      );
    } catch (err) {
      setError(messageFor(err));
    } finally {
      end();
    }
  }

  function selectConfiguration(item: ConfigurationMetadata) {
    setConfigurationRevision(item.configuration_revision);
    setNotice(
      `Selected configuration ${item.configuration_revision} (sequence ${item.revision}) for materialize.`,
    );
  }

  async function onPutConfiguration() {
    if (!session) return;
    if (!begin()) return;
    try {
      let values: JsonObject;
      try {
        const parsed: unknown = JSON.parse(configurationValuesJson);
        if (
          typeof parsed !== "object" ||
          parsed === null ||
          Array.isArray(parsed)
        )
          throw new Error();
        values = parsed as JsonObject;
      } catch {
        throw new ProjectApiError("invalid_request");
      }
      const created = await session.configurations.putConfiguration(
        projectId.trim(),
        newConfigurationRevision.trim(),
        values,
      );
      setConfigurationRevision(created.configuration_revision);
      await refreshConfigurations(session.configurations, projectId.trim());
      setNotice(
        `Stored configuration ${created.configuration_revision} (digest ${created.values_digest}). Non-secret values only; secrets belong in future bindings.`,
      );
      setNewConfigurationRevision(newOperationId("uat-config"));
    } catch (err) {
      if (err instanceof ProjectApiError && err.code === "forbidden") {
        setError(
          `Configuration put denied. Grant organization_administrator (connection.manage) on ${session.targetEnvironmentId}, then retry. ${messageFor(err)}`,
        );
      } else {
        setError(messageFor(err));
      }
    } finally {
      end();
    }
  }

  return (
    <div className="nf-promote" aria-label="Package promote">
      <header className="nf-promote-header">
        <div>
          <span className="nf-promote-eyebrow">NEXUS FLOW DESIGNER</span>
          <h1>Promote</h1>
        </div>
        <div className="nf-promote-header-actions">
          <button type="button" onClick={onClose}>
            Close
          </button>
        </div>
      </header>
      <p className="nf-promote-boundary">
        Export a published Dev release ZIP, then either secure-transfer or
        manually validate/stage into UAT, materialize a destination release, and
        activate. Transfer and import alone never activate. Local-demo tokens
        are Dev-only by default — UAT needs an explicit{" "}
        <code>business_author</code> grant. This UI is not multi-tenant Entra or
        production-provider acceptance.
      </p>

      {!session && (
        <form className="nf-promote-connect" onSubmit={connect}>
          <h2>Connect</h2>
          <p>
            Same org bearer token for source export and target import. Default
            path is Dev → UAT.
          </p>
          <fieldset disabled={busy}>
            <label htmlFor="promote-org">Organization ID</label>
            <input
              id="promote-org"
              value={organizationId}
              onChange={(event) => setOrganizationId(event.target.value)}
              autoComplete="off"
              required
            />
            <div className="nf-promote-env-row">
              <div>
                <label htmlFor="promote-source-env">Source environment</label>
                <input
                  id="promote-source-env"
                  value={sourceEnvironmentId}
                  onChange={(event) =>
                    setSourceEnvironmentId(event.target.value)
                  }
                  autoComplete="off"
                  required
                />
              </div>
              <div>
                <label htmlFor="promote-target-env">Target environment</label>
                <input
                  id="promote-target-env"
                  value={targetEnvironmentId}
                  onChange={(event) =>
                    setTargetEnvironmentId(event.target.value)
                  }
                  autoComplete="off"
                  required
                />
              </div>
            </div>
            <label htmlFor="promote-token">Access token</label>
            <input
              id="promote-token"
              type="password"
              value={token}
              onChange={(event) => setToken(event.target.value)}
              autoComplete="off"
              required
            />
            <button type="submit" className="nf-promote-primary">
              Connect
            </button>
          </fieldset>
        </form>
      )}

      {error && (
        <p className="nf-promote-error" role="alert">
          {error}
        </p>
      )}
      {notice && !error && (
        <p className="nf-promote-notice" role="status">
          {notice}
        </p>
      )}

      {session && (
        <div className="nf-promote-layout">
          <section className="nf-promote-panel" aria-label="Export from source">
            <h2>Export from {session.sourceEnvironmentId}</h2>
            <p>
              Download a portable whole-project ZIP for a published release.
              Draft edits are not included.
            </p>
            <fieldset disabled={busy}>
              <label htmlFor="promote-project">Project ID</label>
              <input
                id="promote-project"
                value={projectId}
                onChange={(event) => setProjectId(event.target.value)}
                autoComplete="off"
                required
              />
              <label htmlFor="promote-release">Release ID</label>
              <input
                id="promote-release"
                value={releaseId}
                onChange={(event) => setReleaseId(event.target.value)}
                autoComplete="off"
                required
              />
            </fieldset>
            <div className="nf-promote-actions">
              <button
                type="button"
                disabled={busy}
                onClick={() => void lookupSourceRelease()}
              >
                Use active release
              </button>
              <button
                type="button"
                className="nf-promote-primary"
                disabled={busy || !projectId.trim() || !releaseId.trim()}
                onClick={() => void onExport()}
              >
                Export package
              </button>
              <button
                type="button"
                disabled={busy || !exported}
                onClick={onDownload}
              >
                Download ZIP
              </button>
            </div>
            {sourceActivation && (
              <ul className="nf-promote-meta">
                <li>
                  Source activation revision {sourceActivation.revision}
                  {sourceActivation.release_id
                    ? ` · ${sourceActivation.release_id}`
                    : " · none"}
                </li>
              </ul>
            )}
            {exported && (
              <>
                <h3>Exported package</h3>
                <ul className="nf-promote-meta">
                  <li>{exported.filename}</li>
                  <li>{exported.bytes.byteLength} bytes</li>
                  {exported.digest && (
                    <li>
                      Digest <code>{exported.digest}</code>
                    </li>
                  )}
                </ul>
              </>
            )}
          </section>

          <section
            className="nf-promote-panel"
            aria-label="Secure transfer to target"
          >
            <h2>Secure transfer to {session.targetEnvironmentId}</h2>
            <p>
              Authenticated handoff replaces download→upload. Export or validate
              first so digest and source revision match the published release.
              The result is a staged target import only — never an activation.
            </p>
            <fieldset disabled={busy}>
              <label htmlFor="promote-xfer-op">Transfer operation ID</label>
              <input
                id="promote-xfer-op"
                value={transferOperationId}
                onChange={(event) => setTransferOperationId(event.target.value)}
                autoComplete="off"
              />
              <label htmlFor="promote-xfer-target-op">
                Target staged-import operation ID
              </label>
              <input
                id="promote-xfer-target-op"
                value={transferTargetOperationId}
                onChange={(event) =>
                  setTransferTargetOperationId(event.target.value)
                }
                autoComplete="off"
              />
            </fieldset>
            <div className="nf-promote-actions">
              <button
                type="button"
                className="nf-promote-primary"
                disabled={
                  busy ||
                  !transferOperationId.trim() ||
                  !transferTargetOperationId.trim() ||
                  (!exported && !validated)
                }
                onClick={() => void onTransfer()}
              >
                Transfer package
              </button>
            </div>
            {transferReceipt && (
              <>
                <h3>Transfer receipt</h3>
                <ul className="nf-promote-meta">
                  <li>
                    {transferReceipt.operation_id} · {transferReceipt.state}
                  </li>
                  <li>
                    {transferReceipt.source_environment_id} →{" "}
                    {transferReceipt.target_environment_id}
                  </li>
                  <li>
                    Target import{" "}
                    <code>{transferReceipt.target_operation_id}</code> ·
                    revision {transferReceipt.target_import_revision}
                  </li>
                  <li>
                    Digest <code>{transferReceipt.package_digest}</code>
                  </li>
                  <li>
                    Actor {transferReceipt.actor_id} ·{" "}
                    {transferReceipt.created_at}
                  </li>
                </ul>
              </>
            )}
          </section>

          <section className="nf-promote-panel" aria-label="Import to target">
            <h2>Import to {session.targetEnvironmentId}</h2>
            <p>
              Validate without saving, or stage an immutable import (manual
              upload path). Reuse the same operation ID for exact retries.
              Prefer secure transfer above when both environments are reachable.
            </p>
            <fieldset disabled={busy}>
              <label htmlFor="promote-zip">Package ZIP (optional upload)</label>
              <input
                id="promote-zip"
                ref={fileRef}
                type="file"
                accept=".zip,application/zip"
                onChange={(event) => void onPickFile(event)}
              />
              <label htmlFor="promote-import-op">Import operation ID</label>
              <input
                id="promote-import-op"
                value={importOperationId}
                onChange={(event) => setImportOperationId(event.target.value)}
                autoComplete="off"
                required
              />
            </fieldset>
            <div className="nf-promote-actions">
              <button
                type="button"
                disabled={busy || !exported}
                onClick={() => void onValidate()}
              >
                Validate package
              </button>
              <button
                type="button"
                className="nf-promote-primary"
                disabled={busy || !exported || !importOperationId.trim()}
                onClick={() => void onStage()}
              >
                Stage import
              </button>
            </div>
            {validated && (
              <>
                <h3>Validated manifest</h3>
                <ul className="nf-promote-meta">
                  <li>
                    {validated.project_id} · release {validated.release_id}
                  </li>
                  <li>Source revision {validated.source_revision}</li>
                  <li>
                    Digest <code>{validated.package_digest}</code>
                  </li>
                  <li>{validated.activity_refs.length} pinned activities</li>
                </ul>
              </>
            )}
            {staged && (
              <>
                <h3>Staged receipt</h3>
                <ul className="nf-promote-meta">
                  <li>
                    {staged.operation_id} · revision {staged.revision}
                  </li>
                  <li>
                    {staged.project_id} / {staged.release_id}
                  </li>
                  <li>
                    Digest <code>{staged.package_digest}</code>
                  </li>
                  <li>
                    Uploader {staged.actor_id} · {staged.created_at}
                  </li>
                </ul>
              </>
            )}
            <h3>Staged imports</h3>
            {imports.length === 0 ? (
              <p className="nf-promote-empty">No staged imports in target.</p>
            ) : (
              <ul className="nf-promote-list">
                {imports.map((item) => (
                  <li key={item.operation_id}>
                    <button
                      type="button"
                      aria-current={
                        staged?.operation_id === item.operation_id
                          ? "true"
                          : undefined
                      }
                      disabled={busy}
                      onClick={() => void selectStaged(item)}
                    >
                      <span className="nf-promote-list-title">
                        {item.operation_id}
                      </span>
                      <span className="nf-promote-list-meta">
                        {item.project_id} · rev {item.revision} ·{" "}
                        {item.package_digest.slice(0, 18)}…
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section
            className="nf-promote-panel"
            aria-label="Materialize destination release"
          >
            <h2>Materialize</h2>
            <p>
              Create a destination project revision and release from a staged
              import. Requires approved catalog artifacts and configuration
              readiness. List/put destination configurations with
              connection.manage; materialize still uses the selected revision
              ID. Does not activate.
            </p>
            <fieldset disabled={busy}>
              <label htmlFor="promote-config">Configuration revision</label>
              <input
                id="promote-config"
                value={configurationRevision}
                onChange={(event) =>
                  setConfigurationRevision(event.target.value)
                }
                autoComplete="off"
              />
            </fieldset>
            <div className="nf-promote-actions">
              <button
                type="button"
                disabled={busy || !session}
                onClick={() => void onRefreshConfigurations()}
              >
                Refresh configurations
              </button>
            </div>
            {configurationStatus && (
              <p className="nf-promote-config-status">{configurationStatus}</p>
            )}
            <h3>Destination configurations</h3>
            {configurations.length === 0 ? (
              <p className="nf-promote-empty">
                No listed revisions. local-v1 may still satisfy local-demo
                readiness without appearing here.
              </p>
            ) : (
              <ul className="nf-promote-list">
                {configurations.map((item) => (
                  <li key={item.configuration_revision}>
                    <button
                      type="button"
                      aria-current={
                        configurationRevision === item.configuration_revision
                          ? "true"
                          : undefined
                      }
                      disabled={busy}
                      onClick={() => selectConfiguration(item)}
                    >
                      <span className="nf-promote-list-title">
                        {item.configuration_revision}
                      </span>
                      <span className="nf-promote-list-meta">
                        seq {item.revision} · {item.values_digest.slice(0, 18)}…
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <fieldset disabled={busy}>
              <label htmlFor="promote-config-new">
                New configuration revision (optional put)
              </label>
              <input
                id="promote-config-new"
                value={newConfigurationRevision}
                onChange={(event) =>
                  setNewConfigurationRevision(event.target.value)
                }
                autoComplete="off"
              />
              <label htmlFor="promote-config-values">
                Non-secret values JSON
              </label>
              <textarea
                id="promote-config-values"
                value={configurationValuesJson}
                onChange={(event) =>
                  setConfigurationValuesJson(event.target.value)
                }
                rows={4}
                spellCheck={false}
              />
            </fieldset>
            <div className="nf-promote-actions">
              <button
                type="button"
                disabled={
                  busy ||
                  !session ||
                  !newConfigurationRevision.trim() ||
                  !configurationValuesJson.trim()
                }
                onClick={() => void onPutConfiguration()}
              >
                Put configuration
              </button>
            </div>
            <fieldset disabled={busy || !staged}>
              <label htmlFor="promote-mat-op">
                Materialization operation ID
              </label>
              <input
                id="promote-mat-op"
                value={materializeOperationId}
                onChange={(event) =>
                  setMaterializeOperationId(event.target.value)
                }
                autoComplete="off"
              />
              <label htmlFor="promote-expected">
                Expected project revision (0 = new project)
              </label>
              <input
                id="promote-expected"
                value={expectedProjectRevision}
                onChange={(event) =>
                  setExpectedProjectRevision(event.target.value)
                }
                inputMode="numeric"
                autoComplete="off"
              />
            </fieldset>
            <div className="nf-promote-actions">
              <button
                type="button"
                className="nf-promote-primary"
                disabled={
                  busy ||
                  !staged ||
                  !materializeOperationId.trim() ||
                  !configurationRevision.trim()
                }
                onClick={() => void onMaterialize()}
              >
                Materialize release
              </button>
            </div>
            {materialized && (
              <>
                <h3>Materialization receipt</h3>
                <ul className="nf-promote-meta">
                  <li>
                    {materialized.operation_id} · {materialized.state}
                  </li>
                  <li>
                    Destination release <code>{materialized.release_id}</code>
                  </li>
                  <li>
                    Project {materialized.project_id} revision{" "}
                    {materialized.revision}
                  </li>
                  <li>
                    Config {materialized.configuration_revision} ·{" "}
                    {materialized.runtime_version}
                  </li>
                </ul>
              </>
            )}
          </section>

          <section className="nf-promote-panel" aria-label="Activate in target">
            <h2>Activate in {session.targetEnvironmentId}</h2>
            <p>
              Point the target project at the materialized release. Running
              executions stay pinned to their original release. Optionally pin a
              BindingRevision that already exists in the target (connection.manage
              to list/put); leave empty for legacy activate.
            </p>
            <fieldset disabled={busy || !materialized}>
              <label htmlFor="promote-act-op">Activation operation ID</label>
              <input
                id="promote-act-op"
                value={activateOperationId}
                onChange={(event) => setActivateOperationId(event.target.value)}
                autoComplete="off"
              />
              <label htmlFor="promote-binding">
                BindingRevision pin (optional)
              </label>
              <input
                id="promote-binding"
                value={bindingRevisionId}
                onChange={(event) => setBindingRevisionId(event.target.value)}
                autoComplete="off"
                placeholder="omit for legacy activate"
              />
            </fieldset>
            <div className="nf-promote-actions">
              <button
                type="button"
                disabled={busy || !session}
                onClick={() => void onRefreshBindings()}
              >
                Refresh bindings
              </button>
            </div>
            {bindingStatus && (
              <p className="nf-promote-config-status">{bindingStatus}</p>
            )}
            <h3>BindingRevisions</h3>
            {bindings.length === 0 ? (
              <p className="nf-promote-empty">
                No listed BindingRevisions. Put one below or leave the pin empty.
              </p>
            ) : (
              <ul className="nf-promote-list">
                {bindings.map((item) => (
                  <li key={item.binding_revision}>
                    <button
                      type="button"
                      aria-current={
                        bindingRevisionId === item.binding_revision
                          ? "true"
                          : undefined
                      }
                      disabled={busy}
                      onClick={() => selectBinding(item)}
                    >
                      <span className="nf-promote-list-title">
                        {item.binding_revision}
                      </span>
                      <span className="nf-promote-list-meta">
                        seq {item.revision} ·{" "}
                        {item.bindings_digest.slice(0, 18)}…
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <fieldset disabled={busy}>
              <label htmlFor="promote-binding-new">
                New BindingRevision (optional put)
              </label>
              <input
                id="promote-binding-new"
                value={newBindingRevision}
                onChange={(event) => setNewBindingRevision(event.target.value)}
                autoComplete="off"
              />
              <label htmlFor="promote-binding-connections">
                Connections JSON (secret references only)
              </label>
              <textarea
                id="promote-binding-connections"
                value={bindingConnectionsJson}
                onChange={(event) =>
                  setBindingConnectionsJson(event.target.value)
                }
                rows={4}
                spellCheck={false}
              />
            </fieldset>
            <div className="nf-promote-actions">
              <button
                type="button"
                disabled={
                  busy ||
                  !session ||
                  !newBindingRevision.trim() ||
                  !bindingConnectionsJson.trim()
                }
                onClick={() => void onPutBinding()}
              >
                Put BindingRevision
              </button>
              <button
                type="button"
                className="nf-promote-primary"
                disabled={busy || !materialized || !activateOperationId.trim()}
                onClick={() => void onActivate()}
              >
                Activate release
              </button>
            </div>
            {targetActivation && (
              <>
                <h3>Target activation</h3>
                <ul className="nf-promote-meta">
                  <li>Revision {targetActivation.revision}</li>
                  <li>
                    Release{" "}
                    {targetActivation.release_id ? (
                      <code>{targetActivation.release_id}</code>
                    ) : (
                      "none"
                    )}
                  </li>
                  {targetActivation.operation_id && (
                    <li>Operation {targetActivation.operation_id}</li>
                  )}
                  {targetActivation.binding_revision_id && (
                    <li>
                      Binding{" "}
                      <code>{targetActivation.binding_revision_id}</code>
                    </li>
                  )}
                </ul>
              </>
            )}
          </section>
        </div>
      )}
    </div>
  );
}

/** Browser/e2e mount helper for coordinator App wiring and local harnesses. */
export async function mountPromote(
  target: string | HTMLElement,
  props: PromoteProps,
): Promise<Root> {
  const element =
    typeof target === "string" ? document.getElementById(target) : target;
  if (!element) throw new Error("Promote mount target was not found");
  const root = createRoot(element);
  root.render(createElement(Promote, props));
  return root;
}
