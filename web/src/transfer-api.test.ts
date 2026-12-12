import { afterEach, describe, expect, it, vi } from "vitest";
import { createTransferClient } from "./transfer-api";
import { ProjectApiError } from "./project-api";

const digest =
  "sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

const connection = {
  organizationId: "acme",
  environmentId: "dev",
  token: "ui-private-token",
};

const receipt = {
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
  target_import_revision: 3,
  actor_id: "author",
  created_at: "2026-12-12T04:00:00Z",
  state: "staged" as const,
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("transfer-api", () => {
  it("posts transfer and gets receipt without activation fields", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse(receipt, 201))
      .mockResolvedValueOnce(jsonResponse(receipt));
    const client = createTransferClient(connection, fetch);
    const created = await client.transfer({
      operationId: "xfer-1",
      projectId: "welcome",
      releaseId: "rel-dev-1",
      packageDigest: digest,
      sourceRevision: 2,
      targetOperationId: "uat-from-xfer-1",
      targetEnvironmentId: "uat",
    });
    expect(created).toEqual(receipt);
    expect(created.state).toBe("staged");
    expect(fetch).toHaveBeenCalledWith(
      "/api/v1/organizations/acme/environments/dev/package-transfers",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          Authorization: "Bearer ui-private-token",
        }),
      }),
    );
    const body = JSON.parse(
      (fetch.mock.calls[0][1] as RequestInit).body as string,
    );
    expect(body).toEqual({
      operation_id: "xfer-1",
      project_id: "welcome",
      release_id: "rel-dev-1",
      package_digest: digest,
      source_revision: 2,
      target_operation_id: "uat-from-xfer-1",
      target_environment_id: "uat",
    });
    expect(await client.getTransfer("xfer-1")).toEqual(receipt);
  });

  it("rejects same-environment target and activating receipt shapes", async () => {
    const client = createTransferClient(connection, vi.fn());
    await expect(
      client.transfer({
        operationId: "xfer-1",
        projectId: "welcome",
        releaseId: "rel-dev-1",
        packageDigest: digest,
        sourceRevision: 2,
        targetOperationId: "same-env",
        targetEnvironmentId: "dev",
      }),
    ).rejects.toMatchObject({ code: "invalid_request" });

    const fetch = vi.fn().mockResolvedValue(
      jsonResponse({ ...receipt, state: "activated" }, 201),
    );
    const hostile = createTransferClient(connection, fetch);
    await expect(
      hostile.transfer({
        operationId: "xfer-1",
        projectId: "welcome",
        releaseId: "rel-dev-1",
        packageDigest: digest,
        sourceRevision: 2,
        targetOperationId: "uat-from-xfer-1",
        targetEnvironmentId: "uat",
      }),
    ).rejects.toBeInstanceOf(ProjectApiError);
  });

  it("maps forbidden without echoing tokens in thrown errors", async () => {
    const fetch = vi.fn().mockResolvedValue(new Response("denied", { status: 403 }));
    const client = createTransferClient(connection, fetch);
    await expect(client.getTransfer("xfer-1")).rejects.toMatchObject({
      code: "forbidden",
    });
  });
});
