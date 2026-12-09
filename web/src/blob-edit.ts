/**
 * Blob get/put Designer authoring (ADR 0075).
 * Visual kinds blob_get / blob_put serialize to wire kind activity with frozen
 * BLOB_*_ACTIVITY_REF pins. proof.v1 only — ADR 0073 keeps graph.v1 HTTP-mock-only.
 */

import {
  BLOB_GET_ACTIVITY_REF,
  BLOB_PUT_ACTIVITY_REF,
  DEFAULT_BLOB_MAX_BYTES,
  HARD_BLOB_MAX_BYTES,
} from "./blob-contract";
import type {
  BlobGetNodeConfig,
  BlobPutNodeConfig,
  DesignerEdge,
  ProjectDocument,
  ProjectNode,
} from "./model";
import { isIdentifier, isObject, type JsonObject } from "./project-api";
import { canInsertAfter } from "./workflow-edit";

export type BlobEditResult =
  | { ok: true; document: ProjectDocument; selectedId: string }
  | { ok: false; message: string };

const NODE_LIMIT = 50;
const clamp = (value: number, minimum: number, maximum: number): number =>
  Math.max(minimum, Math.min(maximum, value));

const OBJECT_KEY_PATTERN =
  /^(?!.*(?:^|\/|\\)\.\.(?:\/|\\|$))[^\x00-\x1f\x7f\\]{1,1024}$/;
const DIGEST_PATTERN = /^sha256:[a-f0-9]{64}$/;

export function defaultBlobGetConfig(): BlobGetNodeConfig {
  return {
    connectionId: "",
    connectionRevision: "",
    fixtureDigest: "",
    objectKey: "docs/example.txt",
    maxBytes: DEFAULT_BLOB_MAX_BYTES,
    contentType: null,
  };
}

export function defaultBlobPutConfig(): BlobPutNodeConfig {
  return {
    ...defaultBlobGetConfig(),
    contentDigest: "",
    contentBytes: 0,
  };
}

export function isBlobGetActivityRef(value: unknown): boolean {
  return (
    isObject(value) &&
    value.activity_id === BLOB_GET_ACTIVITY_REF.activity_id &&
    value.version === BLOB_GET_ACTIVITY_REF.version &&
    value.artifact_digest === BLOB_GET_ACTIVITY_REF.artifact_digest
  );
}

export function isBlobPutActivityRef(value: unknown): boolean {
  return (
    isObject(value) &&
    value.activity_id === BLOB_PUT_ACTIVITY_REF.activity_id &&
    value.version === BLOB_PUT_ACTIVITY_REF.version &&
    value.artifact_digest === BLOB_PUT_ACTIVITY_REF.artifact_digest
  );
}

export function blobGetConfigProblem(config: BlobGetNodeConfig): string | null {
  if (!isIdentifier(config.connectionId))
    return "Connection id must be a nonblank identifier.";
  if (!isIdentifier(config.connectionRevision))
    return "Connection revision must be a nonblank identifier.";
  if (!DIGEST_PATTERN.test(config.fixtureDigest))
    return "Fixture digest must be sha256: followed by 64 hex characters.";
  if (!OBJECT_KEY_PATTERN.test(config.objectKey))
    return "Object key must be 1..1024 characters without .. segments.";
  if (
    !Number.isInteger(config.maxBytes) ||
    config.maxBytes < 1 ||
    config.maxBytes > HARD_BLOB_MAX_BYTES
  )
    return "Max bytes must be an integer from 1 to 4194304.";
  if (
    config.contentType !== null &&
    (typeof config.contentType !== "string" ||
      config.contentType.length < 1 ||
      config.contentType.length > 128)
  )
    return "Content type must be empty or 1..128 characters.";
  return null;
}

export function blobPutConfigProblem(config: BlobPutNodeConfig): string | null {
  const base = blobGetConfigProblem(config);
  if (base) return base;
  if (!DIGEST_PATTERN.test(config.contentDigest))
    return "Content digest must be sha256: followed by 64 hex characters.";
  if (
    !Number.isInteger(config.contentBytes) ||
    config.contentBytes < 0 ||
    config.contentBytes > config.maxBytes
  )
    return "Content bytes must be an integer from 0 to max bytes.";
  return null;
}

export function parseBlobGetConfig(mapping: unknown): BlobGetNodeConfig {
  const value = isObject(mapping) ? mapping : {};
  const maxBytes =
    typeof value.max_bytes === "number" && Number.isInteger(value.max_bytes)
      ? value.max_bytes
      : DEFAULT_BLOB_MAX_BYTES;
  return {
    connectionId:
      typeof value.connection_id === "string" ? value.connection_id : "",
    connectionRevision:
      typeof value.connection_revision === "string"
        ? value.connection_revision
        : "",
    fixtureDigest:
      typeof value.fixture_digest === "string" ? value.fixture_digest : "",
    objectKey: typeof value.object_key === "string" ? value.object_key : "",
    maxBytes,
    contentType:
      typeof value.content_type === "string" ? value.content_type : null,
  };
}

export function parseBlobPutConfig(mapping: unknown): BlobPutNodeConfig {
  const base = parseBlobGetConfig(mapping);
  const value = isObject(mapping) ? mapping : {};
  return {
    ...base,
    contentDigest:
      typeof value.content_digest === "string" ? value.content_digest : "",
    contentBytes:
      typeof value.content_bytes === "number" &&
      Number.isInteger(value.content_bytes)
        ? value.content_bytes
        : 0,
  };
}

export function blobGetMappingFields(config: BlobGetNodeConfig): JsonObject {
  return {
    connection_id: config.connectionId,
    connection_revision: config.connectionRevision,
    execution_mode: "mock",
    fixture_digest: config.fixtureDigest,
    object_key: config.objectKey,
    max_bytes: config.maxBytes,
    content_type: config.contentType,
  };
}

export function blobPutMappingFields(config: BlobPutNodeConfig): JsonObject {
  return {
    ...blobGetMappingFields(config),
    content_digest: config.contentDigest,
    content_bytes: config.contentBytes,
  };
}

function allocateBlobId(
  document: ProjectDocument,
  kind: "blob_get" | "blob_put",
): string {
  const prefix = kind === "blob_get" ? "blob-get" : "blob-put";
  let sequence = 1;
  while (
    document.nodes.some((node) => node.id === `${prefix}-${sequence}`) ||
    document.edges.some(
      (edge) =>
        edge.id === `${prefix}-${sequence}-next` ||
        edge.id.startsWith(`${prefix}-${sequence}-`),
    )
  )
    sequence += 1;
  return `${prefix}-${sequence}`;
}

function insertBlobStep(
  document: ProjectDocument,
  afterId: string,
  kind: "blob_get" | "blob_put",
): BlobEditResult {
  if (document.nodes.length >= NODE_LIMIT)
    return { ok: false, message: "Workflows are limited to 50 steps." };
  if (!canInsertAfter(document, afterId)) {
    return {
      ok: false,
      message:
        "Select a step with exactly one outgoing path to insert a Blob step after it.",
    };
  }
  const source = document.nodes.find((node) => node.id === afterId)!;
  const outgoing = document.edges.find((edge) => edge.source === afterId)!;
  const id = allocateBlobId(document, kind);
  const node: ProjectNode =
    kind === "blob_get"
      ? {
          id,
          kind: "blob_get",
          label: "Blob get",
          description: "Mock fixture not selected",
          x: clamp(source.x + 120, 80, 1090),
          y: clamp(source.y + 96, 40, 740),
          blobGet: defaultBlobGetConfig(),
          policy: {
            timeoutSeconds: 30,
            maximumAttempts: 1,
            initialIntervalSeconds: 1,
            backoffCoefficient: 2,
            maximumIntervalSeconds: null,
            nonRetryableErrorTypes: [],
          },
        }
      : {
          id,
          kind: "blob_put",
          label: "Blob put",
          description: "Mock fixture not selected",
          x: clamp(source.x + 120, 80, 1090),
          y: clamp(source.y + 96, 40, 740),
          blobPut: defaultBlobPutConfig(),
          policy: {
            timeoutSeconds: 30,
            maximumAttempts: 1,
            initialIntervalSeconds: 1,
            backoffCoefficient: 2,
            maximumIntervalSeconds: null,
            nonRetryableErrorTypes: [],
          },
        };
  const { targetPort, ...retargeted } = outgoing;
  const nextEdge: DesignerEdge = {
    id: `${id}-next`,
    source: id,
    target: outgoing.target,
    ...(targetPort ? { targetPort } : {}),
  };
  return {
    ok: true,
    selectedId: id,
    document: {
      nodes: [...document.nodes, node],
      edges: [
        ...document.edges.map((edge) =>
          edge.id === outgoing.id ? { ...retargeted, target: id } : edge,
        ),
        nextEdge,
      ],
    },
  };
}

export function insertBlobGetStep(
  document: ProjectDocument,
  afterId: string,
): BlobEditResult {
  return insertBlobStep(document, afterId, "blob_get");
}

export function insertBlobPutStep(
  document: ProjectDocument,
  afterId: string,
): BlobEditResult {
  return insertBlobStep(document, afterId, "blob_put");
}

export function setBlobGetConfig(
  document: ProjectDocument,
  nodeId: string,
  config: BlobGetNodeConfig,
): BlobEditResult {
  const problem = blobGetConfigProblem(config);
  if (problem) return { ok: false, message: problem };
  const node = document.nodes.find((item) => item.id === nodeId);
  if (!node || node.kind !== "blob_get")
    return { ok: false, message: "Select a Blob get step." };
  return {
    ok: true,
    selectedId: nodeId,
    document: {
      nodes: document.nodes.map((item) =>
        item.id === nodeId
          ? {
              ...item,
              blobGet: { ...config },
              description: `${config.connectionId}/${config.connectionRevision}`,
            }
          : item,
      ),
      edges: document.edges,
    },
  };
}

export function setBlobPutConfig(
  document: ProjectDocument,
  nodeId: string,
  config: BlobPutNodeConfig,
): BlobEditResult {
  const problem = blobPutConfigProblem(config);
  if (problem) return { ok: false, message: problem };
  const node = document.nodes.find((item) => item.id === nodeId);
  if (!node || node.kind !== "blob_put")
    return { ok: false, message: "Select a Blob put step." };
  return {
    ok: true,
    selectedId: nodeId,
    document: {
      nodes: document.nodes.map((item) =>
        item.id === nodeId
          ? {
              ...item,
              blobPut: { ...config },
              description: `${config.connectionId}/${config.connectionRevision}`,
            }
          : item,
      ),
      edges: document.edges,
    },
  };
}
