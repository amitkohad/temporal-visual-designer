import { describe, expect, it } from "vitest";
import {
  BLOB_GET_ACTIVITY_REF,
  BLOB_PUT_ACTIVITY_REF,
} from "./blob-contract";
import {
  blobGetConfigProblem,
  blobPutConfigProblem,
  blobGetMappingFields,
  blobPutMappingFields,
  defaultBlobGetConfig,
  defaultBlobPutConfig,
  insertBlobGetStep,
  insertBlobPutStep,
  setBlobGetConfig,
  setBlobPutConfig,
} from "./blob-edit";
import type { ProjectDocument } from "./model";

const base: ProjectDocument = {
  nodes: [
    {
      id: "start",
      kind: "start",
      label: "Start",
      description: "",
      x: 100,
      y: 100,
    },
    {
      id: "end",
      kind: "end",
      label: "End",
      description: "",
      x: 300,
      y: 100,
    },
  ],
  edges: [{ id: "start-next", source: "start", target: "end" }],
};

const DIGEST = `sha256:${"a".repeat(64)}`;

describe("blob-edit", () => {
  it("rejects parent-path object keys and oversized put bytes", () => {
    expect(
      blobGetConfigProblem({
        ...defaultBlobGetConfig(),
        connectionId: "files",
        connectionRevision: "v1",
        fixtureDigest: DIGEST,
        objectKey: "../secret",
      }),
    ).toMatch(/object key/i);
    expect(
      blobPutConfigProblem({
        ...defaultBlobPutConfig(),
        connectionId: "files",
        connectionRevision: "v1",
        fixtureDigest: DIGEST,
        objectKey: "docs/a.txt",
        contentDigest: DIGEST,
        contentBytes: 2_000_000,
        maxBytes: 1_048_576,
      }),
    ).toMatch(/content bytes/i);
  });

  it("inserts blob get/put steps and maps mock fixture fields", () => {
    const getInserted = insertBlobGetStep(base, "start");
    expect(getInserted.ok).toBe(true);
    if (!getInserted.ok) return;
    const getNode = getInserted.document.nodes.find(
      (node) => node.kind === "blob_get",
    )!;
    expect(getNode.blobGet?.objectKey).toBe("docs/example.txt");
    const configured = setBlobGetConfig(getInserted.document, getNode.id, {
      connectionId: "files",
      connectionRevision: "v1",
      fixtureDigest: DIGEST,
      objectKey: "docs/a.txt",
      maxBytes: 1024,
      contentType: "text/plain",
    });
    expect(configured.ok).toBe(true);
    if (!configured.ok) return;
    expect(
      blobGetMappingFields(
        configured.document.nodes.find((n) => n.id === getNode.id)!.blobGet!,
      ),
    ).toMatchObject({
      execution_mode: "mock",
      fixture_digest: DIGEST,
      object_key: "docs/a.txt",
      max_bytes: 1024,
    });
    expect(BLOB_GET_ACTIVITY_REF.activity_id).toBe("nexus.blob.get");

    const putInserted = insertBlobPutStep(base, "start");
    expect(putInserted.ok).toBe(true);
    if (!putInserted.ok) return;
    const putNode = putInserted.document.nodes.find(
      (node) => node.kind === "blob_put",
    )!;
    const putConfigured = setBlobPutConfig(putInserted.document, putNode.id, {
      connectionId: "files",
      connectionRevision: "v1",
      fixtureDigest: DIGEST,
      objectKey: "docs/out.txt",
      maxBytes: 1024,
      contentDigest: DIGEST,
      contentBytes: 12,
      contentType: null,
    });
    expect(putConfigured.ok).toBe(true);
    if (!putConfigured.ok) return;
    expect(
      blobPutMappingFields(
        putConfigured.document.nodes.find((n) => n.id === putNode.id)!.blobPut!,
      ),
    ).toMatchObject({
      content_digest: DIGEST,
      content_bytes: 12,
      execution_mode: "mock",
    });
    expect(BLOB_PUT_ACTIVITY_REF.version).toBe("1.0.0");
  });
});
