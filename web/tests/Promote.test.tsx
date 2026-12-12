import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import Promote from "../src/Promote";
import type {
  BindingClient,
  BindingRevisionMetadata,
} from "../src/binding-api";
import type {
  ConfigurationClient,
  ConfigurationMetadata,
} from "../src/configuration-api";
import type {
  MaterializationReceipt,
  PackageClient,
  PackageImportMetadata,
  PackageManifest,
} from "../src/package-api";
import type { ProjectActivation, ReleaseClient } from "../src/release-api";
import type {
  SecurePackageTransferReceipt,
  TransferClient,
} from "../src/transfer-api";
import { ProjectApiError } from "../src/project-api";

const digest =
  "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

const connection = {
  organizationId: "acme",
  environmentId: "dev",
  token: "ui-private-token",
};

const zipBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x00]).buffer;

const manifest: PackageManifest = {
  package_schema_version: "0.1",
  organization_id: "acme",
  project_id: "welcome",
  release_id: "rel-dev-1",
  source_revision: 2,
  created_at: "2026-11-15T00:00:00Z",
  runtime_version: "proof.v1",
  activity_refs: [],
  content_index: [
    {
      path: "manifest.json",
      size: 12,
      checksum: digest,
      media_type: "application/json",
    },
  ],
  content_digest: digest,
  executable_digest: digest,
  package_digest: digest,
};

const staged: PackageImportMetadata = {
  operation_id: "uat-import-001",
  revision: 1,
  project_id: "welcome",
  release_id: "rel-dev-1",
  package_digest: digest,
  source_revision: 2,
  actor_id: "author",
  created_at: "2026-11-15T00:00:00Z",
  state: "staged",
};

const materialized: MaterializationReceipt = {
  operation_id: "uat-materialize-001",
  import_operation_id: "uat-import-001",
  project_id: "welcome",
  package_digest: digest,
  source_release_id: "rel-dev-1",
  source_revision: 2,
  release_id: "import-dest-1",
  revision: 1,
  configuration_revision: "uat-config-v1",
  runtime_version: "proof.v1",
  actor_id: "author",
  created_at: "2026-11-15T00:01:00Z",
  state: "materialized",
};

const sourceActivation: ProjectActivation = {
  revision: 1,
  release_id: "rel-dev-1",
  project_id: "welcome",
  operation_id: "dev-activate",
  previous_release_id: null,
  runtime_version: "proof.v1",
  configuration_revision: "local-v1",
  checksum: digest,
  actor_id: "author",
  created_at: "2026-11-15T00:00:00Z",
};

const targetActivation: ProjectActivation = {
  revision: 1,
  release_id: "import-dest-1",
  project_id: "welcome",
  operation_id: "uat-activate-001",
  previous_release_id: null,
  runtime_version: "proof.v1",
  configuration_revision: "uat-config-v1",
  checksum: digest,
  actor_id: "author",
  created_at: "2026-11-15T00:02:00Z",
};

function mockPackageClient(
  overrides: Partial<PackageClient> = {},
): PackageClient {
  return {
    exportPackage: vi.fn().mockResolvedValue({
      bytes: zipBytes,
      digest,
      filename: "nexus-flow-project.zip",
    }),
    validatePackage: vi.fn().mockResolvedValue(manifest),
    stageImport: vi.fn().mockResolvedValue(staged),
    listImports: vi.fn().mockResolvedValue({
      items: [],
      next_before_revision: null,
    }),
    getImport: vi.fn().mockResolvedValue(staged),
    getImportManifest: vi.fn().mockResolvedValue(manifest),
    materialize: vi.fn().mockResolvedValue(materialized),
    getMaterialization: vi.fn().mockResolvedValue(materialized),
    ...overrides,
  };
}

function mockReleaseClient(
  overrides: Partial<ReleaseClient> = {},
): ReleaseClient {
  return {
    publish: vi.fn(),
    getActivation: vi.fn().mockResolvedValue({ revision: 0, release_id: null }),
    activate: vi.fn().mockResolvedValue(targetActivation),
    start: vi.fn(),
    getExecution: vi.fn(),
    ...overrides,
  };
}

const configMeta: ConfigurationMetadata = {
  project_id: "welcome",
  configuration_revision: "uat-config-v1",
  revision: 1,
  values_digest: digest,
  actor_id: "admin",
  created_at: "2026-11-15T00:00:00Z",
};

function mockConfigurationClient(
  overrides: Partial<ConfigurationClient> = {},
): ConfigurationClient {
  return {
    putConfiguration: vi.fn().mockResolvedValue(configMeta),
    getConfiguration: vi.fn().mockResolvedValue(configMeta),
    listConfigurations: vi.fn().mockResolvedValue({
      items: [configMeta],
      next_before_revision: null,
    }),
    ...overrides,
  };
}

const bindingMeta: BindingRevisionMetadata = {
  project_id: "welcome",
  binding_revision: "uat-bind-v1",
  revision: 1,
  bindings_digest: digest,
  actor_id: "admin",
  created_at: "2026-11-15T00:00:00Z",
};

function mockBindingClient(
  overrides: Partial<BindingClient> = {},
): BindingClient {
  return {
    putBinding: vi.fn().mockResolvedValue(bindingMeta),
    getBinding: vi.fn().mockResolvedValue(bindingMeta),
    listBindings: vi.fn().mockResolvedValue({
      items: [bindingMeta],
      next_before_revision: null,
    }),
    ...overrides,
  };
}

const transferReceipt: SecurePackageTransferReceipt = {
  operation_id: "xfer-1",
  source_organization_id: "acme",
  source_environment_id: "dev",
  target_organization_id: "acme",
  target_environment_id: "uat",
  project_id: "welcome",
  release_id: "rel-dev-1",
  package_digest: digest,
  source_revision: 2,
  target_operation_id: "uat-from-xfer-1",
  target_import_revision: 1,
  actor_id: "author",
  created_at: "2026-11-15T00:02:00Z",
  state: "staged",
};

function mockTransferClient(
  overrides: Partial<TransferClient> = {},
): TransferClient {
  return {
    transfer: vi.fn().mockResolvedValue(transferReceipt),
    getTransfer: vi.fn().mockResolvedValue(transferReceipt),
    ...overrides,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Promote critical path", () => {
  it("exports, stages, materializes, and activates through injected clients", async () => {
    const listed: PackageImportMetadata[] = [];
    const source = mockPackageClient();
    const target = mockPackageClient({
      listImports: vi.fn(async () => ({
        items: [...listed],
        next_before_revision: null,
      })),
      stageImport: vi.fn(async (operationId: string) => {
        const next = { ...staged, operation_id: operationId };
        listed.splice(0, listed.length, next);
        return next;
      }),
      materialize: vi.fn(async () => materialized),
    });
    const sourceRelease = mockReleaseClient({
      getActivation: vi.fn().mockResolvedValue(sourceActivation),
    });
    const release = mockReleaseClient({
      getActivation: vi
        .fn()
        .mockResolvedValue({ revision: 0, release_id: null }),
      activate: vi.fn().mockResolvedValue(targetActivation),
    });
    const configurations = mockConfigurationClient();
    const bindings = mockBindingClient();
    const transfers = mockTransferClient();
    const user = userEvent.setup();
    render(
      <Promote
        onClose={() => undefined}
        connection={connection}
        sourceClient={source}
        targetClient={target}
        sourceReleaseClient={sourceRelease}
        releaseClient={release}
        configurationClient={configurations}
        bindingClient={bindings}
        transferClient={transfers}
      />,
    );

    await waitFor(() => expect(target.listImports).toHaveBeenCalled());
    await waitFor(() =>
      expect(configurations.listConfigurations).toHaveBeenCalledWith(
        "welcome",
        50,
      ),
    );
    await waitFor(() =>
      expect(bindings.listBindings).toHaveBeenCalledWith("welcome", 50),
    );
    expect(screen.getByRole("heading", { name: "Promote" })).toBeVisible();
    expect(screen.getByText(/never activate/i)).toBeVisible();
    expect(
      screen.getByRole("button", { name: /uat-config-v1/i }),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: /uat-config-v1/i }));
    expect(screen.getByLabelText("Configuration revision")).toHaveValue(
      "uat-config-v1",
    );

    await user.click(
      screen.getByRole("button", { name: "Use active release" }),
    );
    await waitFor(() =>
      expect(sourceRelease.getActivation).toHaveBeenCalledWith("welcome"),
    );
    expect(screen.getByLabelText("Release ID")).toHaveValue("rel-dev-1");

    await user.click(screen.getByRole("button", { name: "Export package" }));
    await waitFor(() =>
      expect(source.exportPackage).toHaveBeenCalledWith("welcome", "rel-dev-1"),
    );
    expect(
      await screen.findByText(/Exported nexus-flow-project.zip/),
    ).toBeVisible();

    const importOp = screen.getByLabelText("Import operation ID");
    await user.clear(importOp);
    await user.type(importOp, "uat-import-001");

    await user.click(screen.getByRole("button", { name: "Validate package" }));
    await waitFor(() => expect(target.validatePackage).toHaveBeenCalled());
    expect(
      await screen.findByText(/Validated welcome release rel-dev-1/),
    ).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Stage import" }));
    await waitFor(() =>
      expect(target.stageImport).toHaveBeenCalledWith(
        "uat-import-001",
        zipBytes,
      ),
    );
    expect(
      await screen.findByText(/Staged import uat-import-001/),
    ).toBeVisible();

    const matPanel = screen.getByLabelText("Materialize destination release");
    const matOp = within(matPanel).getByLabelText(
      "Materialization operation ID",
    );
    await user.clear(matOp);
    await user.type(matOp, "uat-materialize-001");
    await user.click(
      within(matPanel).getByRole("button", { name: "Materialize release" }),
    );
    await waitFor(() =>
      expect(target.materialize).toHaveBeenCalledWith("uat-import-001", {
        operationId: "uat-materialize-001",
        expectedProjectRevision: 0,
        configurationRevision: "uat-config-v1",
      }),
    );
    expect(
      await screen.findByText(/Materialized destination release import-dest-1/),
    ).toBeVisible();

    const actPanel = screen.getByLabelText("Activate in target");
    const actOp = within(actPanel).getByLabelText("Activation operation ID");
    await user.clear(actOp);
    await user.type(actOp, "uat-activate-001");
    await user.click(
      within(actPanel).getByRole("button", { name: "Activate release" }),
    );
    await waitFor(() =>
      expect(release.activate).toHaveBeenCalledWith("welcome", {
        releaseId: "import-dest-1",
        configurationRevision: "uat-config-v1",
        operationId: "uat-activate-001",
        expectedRevision: 0,
        runtimeVersion: "proof.v1",
        action: "activate",
      }),
    );
    expect(
      await screen.findByText(/Activated import-dest-1 in uat/),
    ).toBeVisible();

    const configPanel = screen.getByLabelText(
      "Materialize destination release",
    );
    const values = within(configPanel).getByLabelText("Non-secret values JSON");
    fireEvent.change(values, {
      target: { value: '{"approval_region":"west"}' },
    });
    const newRev = within(configPanel).getByLabelText(
      "New configuration revision (optional put)",
    );
    fireEvent.change(newRev, { target: { value: "uat-config-v2" } });
    await user.click(
      within(configPanel).getByRole("button", { name: "Put configuration" }),
    );
    await waitFor(() =>
      expect(configurations.putConfiguration).toHaveBeenCalledWith(
        "welcome",
        "uat-config-v2",
        { approval_region: "west" },
      ),
    );
  });

  it("surfaces missing UAT grant without claiming Entra multi-tenant readiness", async () => {
    const target = mockPackageClient({
      listImports: vi.fn().mockRejectedValue(new ProjectApiError("forbidden")),
    });
    render(
      <Promote
        onClose={() => undefined}
        connection={connection}
        sourceClient={mockPackageClient()}
        targetClient={target}
        sourceReleaseClient={mockReleaseClient()}
        releaseClient={mockReleaseClient()}
        configurationClient={mockConfigurationClient()}
        bindingClient={mockBindingClient()}
        transferClient={mockTransferClient()}
      />,
    );
    expect(await screen.findByText(/business_author on UAT/i)).toBeVisible();
    expect(screen.getByText(/not multi-tenant Entra/i)).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Stage import" }),
    ).toBeInTheDocument();
  });

  it("keeps materialize usable when configuration list is forbidden", async () => {
    const configurations = mockConfigurationClient({
      listConfigurations: vi
        .fn()
        .mockRejectedValue(new ProjectApiError("forbidden")),
    });
    render(
      <Promote
        onClose={() => undefined}
        connection={connection}
        sourceClient={mockPackageClient()}
        targetClient={mockPackageClient()}
        sourceReleaseClient={mockReleaseClient()}
        releaseClient={mockReleaseClient()}
        configurationClient={configurations}
        bindingClient={mockBindingClient()}
        transferClient={mockTransferClient()}
      />,
    );
    expect(
      await screen.findByText(
        /Configuration list denied — connection\.manage \(organization_administrator\)/i,
      ),
    ).toBeVisible();
    expect(screen.getByLabelText("Configuration revision")).toHaveValue(
      "local-v1",
    );
  });

  it("lists BindingRevisions, puts one, and pins it on activate", async () => {
    const listed: PackageImportMetadata[] = [staged];
    const target = mockPackageClient({
      listImports: vi.fn(async () => ({
        items: [...listed],
        next_before_revision: null,
      })),
      getImport: vi.fn().mockResolvedValue(staged),
      materialize: vi.fn().mockResolvedValue(materialized),
    });
    const release = mockReleaseClient({
      getActivation: vi
        .fn()
        .mockResolvedValue({ revision: 0, release_id: null }),
      activate: vi.fn().mockResolvedValue({
        ...targetActivation,
        binding_revision_id: "uat-bind-v2",
      }),
    });
    const createdBinding = {
      ...bindingMeta,
      binding_revision: "uat-bind-v2",
      revision: 2,
    };
    const bindings = mockBindingClient({
      listBindings: vi
        .fn()
        .mockResolvedValueOnce({
          items: [bindingMeta],
          next_before_revision: null,
        })
        .mockResolvedValue({
          items: [bindingMeta, createdBinding],
          next_before_revision: null,
        }),
      putBinding: vi.fn().mockResolvedValue(createdBinding),
    });
    const user = userEvent.setup();
    render(
      <Promote
        onClose={() => undefined}
        connection={connection}
        sourceClient={mockPackageClient()}
        targetClient={target}
        sourceReleaseClient={mockReleaseClient({
          getActivation: vi.fn().mockResolvedValue(sourceActivation),
        })}
        releaseClient={release}
        configurationClient={mockConfigurationClient()}
        bindingClient={bindings}
        transferClient={mockTransferClient()}
      />,
    );

    await waitFor(() =>
      expect(bindings.listBindings).toHaveBeenCalledWith("welcome", 50),
    );
    expect(
      await screen.findByRole("button", { name: /uat-bind-v1/i }),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: /uat-bind-v1/i }));
    expect(screen.getByLabelText("BindingRevision pin (optional)")).toHaveValue(
      "uat-bind-v1",
    );

    const actPanel = screen.getByLabelText("Activate in target");
    const connections = within(actPanel).getByLabelText(
      "Connections JSON (secret references only)",
    );
    fireEvent.change(connections, { target: { value: "[]" } });
    const newRev = within(actPanel).getByLabelText(
      "New BindingRevision (optional put)",
    );
    fireEvent.change(newRev, { target: { value: "uat-bind-v2" } });
    await user.click(
      within(actPanel).getByRole("button", { name: "Put BindingRevision" }),
    );
    await waitFor(() =>
      expect(bindings.putBinding).toHaveBeenCalledWith("welcome", "uat-bind-v2", {
        connections: [],
      }),
    );
    expect(screen.getByLabelText("BindingRevision pin (optional)")).toHaveValue(
      "uat-bind-v2",
    );

    await user.click(
      screen.getByRole("button", { name: /uat-import-001/i }),
    );
    const matPanel = screen.getByLabelText("Materialize destination release");
    await user.click(
      within(matPanel).getByRole("button", { name: "Materialize release" }),
    );
    await waitFor(() => expect(target.materialize).toHaveBeenCalled());

    const actOp = within(actPanel).getByLabelText("Activation operation ID");
    await user.clear(actOp);
    await user.type(actOp, "uat-activate-bound");
    await user.click(
      within(actPanel).getByRole("button", { name: "Activate release" }),
    );
    await waitFor(() =>
      expect(release.activate).toHaveBeenCalledWith("welcome", {
        releaseId: "import-dest-1",
        configurationRevision: "uat-config-v1",
        operationId: "uat-activate-bound",
        expectedRevision: 0,
        runtimeVersion: "proof.v1",
        action: "activate",
        bindingRevisionId: "uat-bind-v2",
      }),
    );
    expect(
      await screen.findByText(/pinned to BindingRevision uat-bind-v2/),
    ).toBeVisible();
  });

  it("keeps activate usable when binding list is forbidden", async () => {
    const bindings = mockBindingClient({
      listBindings: vi
        .fn()
        .mockRejectedValue(new ProjectApiError("forbidden")),
    });
    render(
      <Promote
        onClose={() => undefined}
        connection={connection}
        sourceClient={mockPackageClient()}
        targetClient={mockPackageClient()}
        sourceReleaseClient={mockReleaseClient()}
        releaseClient={mockReleaseClient()}
        configurationClient={mockConfigurationClient()}
        bindingClient={bindings}
        transferClient={mockTransferClient()}
      />,
    );
    expect(
      await screen.findByText(
        /Binding list denied — connection\.manage \(organization_administrator\)/i,
      ),
    ).toBeVisible();
    expect(screen.getByLabelText("BindingRevision pin (optional)")).toHaveValue(
      "",
    );
  });

  it("secure-transfers a validated package and shows staged receipt only", async () => {
    const listed: PackageImportMetadata[] = [];
    const stagedFromTransfer = {
      ...staged,
      operation_id: "uat-from-xfer-1",
    };
    const target = mockPackageClient({
      listImports: vi.fn(async () => ({
        items: [...listed],
        next_before_revision: null,
      })),
      getImport: vi.fn().mockResolvedValue(stagedFromTransfer),
      validatePackage: vi.fn().mockResolvedValue(manifest),
    });
    const transfers = mockTransferClient({
      transfer: vi.fn().mockImplementation(async () => {
        listed.splice(0, listed.length, stagedFromTransfer);
        return transferReceipt;
      }),
    });
    const user = userEvent.setup();
    render(
      <Promote
        onClose={() => undefined}
        connection={connection}
        sourceClient={mockPackageClient()}
        targetClient={target}
        sourceReleaseClient={mockReleaseClient({
          getActivation: vi.fn().mockResolvedValue(sourceActivation),
        })}
        releaseClient={mockReleaseClient()}
        configurationClient={mockConfigurationClient()}
        bindingClient={mockBindingClient()}
        transferClient={transfers}
      />,
    );

    await waitFor(() => expect(target.listImports).toHaveBeenCalled());
    await user.click(
      screen.getByRole("button", { name: "Use active release" }),
    );
    await user.click(screen.getByRole("button", { name: "Export package" }));
    await waitFor(() =>
      expect(screen.getByText(/Exported nexus-flow-project.zip/)).toBeVisible(),
    );

    const xferPanel = screen.getByLabelText("Secure transfer to target");
    const xferOp = within(xferPanel).getByLabelText("Transfer operation ID");
    fireEvent.change(xferOp, { target: { value: "xfer-1" } });
    const targetOp = within(xferPanel).getByLabelText(
      "Target staged-import operation ID",
    );
    fireEvent.change(targetOp, { target: { value: "uat-from-xfer-1" } });
    await user.click(
      within(xferPanel).getByRole("button", { name: "Transfer package" }),
    );

    await waitFor(() =>
      expect(transfers.transfer).toHaveBeenCalledWith({
        operationId: "xfer-1",
        projectId: "welcome",
        releaseId: "rel-dev-1",
        packageDigest: digest,
        sourceRevision: 2,
        targetOperationId: "uat-from-xfer-1",
        targetEnvironmentId: "uat",
      }),
    );
    expect(
      await screen.findByText(/Transfer does not activate/),
    ).toBeVisible();
    expect(within(xferPanel).getByText(/xfer-1 · staged/)).toBeVisible();
    expect(screen.queryByText(/Activated /i)).not.toBeInTheDocument();
    expect(target.getImport).toHaveBeenCalledWith("uat-from-xfer-1");
  });
});
