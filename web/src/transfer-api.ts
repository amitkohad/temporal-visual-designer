/**
 * Secure package-transfer client (F09 / ADR 0082 React slice).
 * Calls source-environment signed APIs; stages target without activating.
 * Same privacy posture as project-api (bearer in Authorization only).
 */
import {
  ProjectApiError,
  isIdentifier,
  isObject,
  type ProjectConnection,
  type ProjectErrorCode,
} from "./project-api";

export type { ProjectConnection, ProjectErrorCode };
export { ProjectApiError as TransferApiError };

export interface SecurePackageTransferParams {
  operationId: string;
  projectId: string;
  releaseId: string;
  packageDigest: string;
  sourceRevision: number;
  targetOperationId: string;
  targetEnvironmentId: string;
}

export interface SecurePackageTransferReceipt {
  operation_id: string;
  source_organization_id: string;
  source_environment_id: string;
  target_organization_id: string;
  target_environment_id: string;
  project_id: string;
  release_id: string;
  package_digest: string;
  source_revision: number;
  target_operation_id: string;
  target_import_revision: number;
  actor_id: string;
  created_at: string;
  state: "staged";
}

export interface TransferClient {
  transfer(
    params: SecurePackageTransferParams,
  ): Promise<SecurePackageTransferReceipt>;
  getTransfer(operationId: string): Promise<SecurePackageTransferReceipt>;
}

const MAX_BYTES = 6 * 1024 * 1024;
const DIGEST = /^sha256:[a-f0-9]{64}$/;
const TIMESTAMP =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|\+00:00)$/;

function positive(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function isDigest(value: unknown): value is string {
  return typeof value === "string" && DIGEST.test(value);
}

function isTimestamp(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= 64 &&
    TIMESTAMP.test(value) &&
    Number.isFinite(Date.parse(value))
  );
}

function isActorId(value: unknown): value is string {
  return typeof value === "string" && value.length >= 1 && value.length <= 256;
}

function parseReceipt(value: unknown): SecurePackageTransferReceipt {
  if (
    !isObject(value) ||
    !isIdentifier(value.operation_id) ||
    !isIdentifier(value.source_organization_id) ||
    !isIdentifier(value.source_environment_id) ||
    !isIdentifier(value.target_organization_id) ||
    !isIdentifier(value.target_environment_id) ||
    !isIdentifier(value.project_id) ||
    !isIdentifier(value.release_id) ||
    !isDigest(value.package_digest) ||
    !positive(value.source_revision) ||
    !isIdentifier(value.target_operation_id) ||
    !positive(value.target_import_revision) ||
    !isActorId(value.actor_id) ||
    !isTimestamp(value.created_at) ||
    value.state !== "staged"
  )
    throw new Error();
  if (value.source_organization_id !== value.target_organization_id)
    throw new Error();
  if (value.source_environment_id === value.target_environment_id)
    throw new Error();
  return {
    operation_id: value.operation_id,
    source_organization_id: value.source_organization_id,
    source_environment_id: value.source_environment_id,
    target_organization_id: value.target_organization_id,
    target_environment_id: value.target_environment_id,
    project_id: value.project_id,
    release_id: value.release_id,
    package_digest: value.package_digest,
    source_revision: value.source_revision,
    target_operation_id: value.target_operation_id,
    target_import_revision: value.target_import_revision,
    actor_id: value.actor_id,
    created_at: value.created_at,
    state: "staged",
  };
}

async function boundedJson(
  response: Response,
  signal: AbortSignal,
): Promise<unknown> {
  const cancelBody = () => {
    void response.body?.cancel().catch(() => undefined);
  };
  const length = response.headers.get("content-length");
  if (
    length !== null &&
    (!/^\d+$/.test(length) || Number(length) > MAX_BYTES)
  ) {
    cancelBody();
    throw new Error();
  }
  if (
    !(response.headers.get("content-type") ?? "")
      .toLowerCase()
      .split(";")[0]
      .trim()
      .endsWith("/json")
  ) {
    cancelBody();
    throw new Error();
  }
  const reader = response.body?.getReader();
  if (!reader) throw new Error();
  const chunks: Uint8Array[] = [];
  let count = 0;
  const abort = () => {
    void reader.cancel().catch(() => undefined);
  };
  signal.addEventListener("abort", abort, { once: true });
  try {
    if (signal.aborted) {
      abort();
      throw new Error();
    }
    for (;;) {
      const { done, value } = await reader.read();
      if (signal.aborted) throw new Error();
      if (done) break;
      count += value.byteLength;
      if (count > MAX_BYTES) throw new Error();
      chunks.push(value);
    }
  } catch {
    void reader.cancel().catch(() => undefined);
    throw new Error();
  } finally {
    signal.removeEventListener("abort", abort);
    reader.releaseLock();
  }
  const bytes = new Uint8Array(count);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
}

export function createTransferClient(
  connection: ProjectConnection,
  fetcher: typeof fetch = fetch,
): TransferClient {
  if (
    !connection ||
    !isIdentifier(connection.organizationId) ||
    !isIdentifier(connection.environmentId) ||
    typeof connection.token !== "string" ||
    connection.token.length < 1 ||
    connection.token.length > 16384 ||
    !/^[A-Za-z0-9._~+\/-]+=*$/.test(connection.token) ||
    typeof fetcher !== "function"
  )
    throw new ProjectApiError("invalid_request");
  const organizationId = connection.organizationId;
  const environmentId = connection.environmentId;
  const token = connection.token;
  const base = `/api/v1/organizations/${organizationId}/environments/${environmentId}`;

  async function requestJson(
    path: string,
    init: {
      method: "GET" | "POST";
      body?: string;
      ok?: ReadonlySet<number>;
    },
  ): Promise<unknown> {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new ProjectApiError("unavailable"));
      }, 30000);
    });
    const ok = init.ok ?? new Set([200]);
    try {
      const operation = (async () => {
        const headers: Record<string, string> = {
          Authorization: `Bearer ${token}`,
          Accept: "application/json",
        };
        if (init.body !== undefined)
          headers["Content-Type"] = "application/json";
        const response = await fetcher(base + path, {
          method: init.method,
          headers,
          ...(init.body === undefined ? {} : { body: init.body }),
          signal: controller.signal,
          redirect: "error",
          cache: "no-store",
          credentials: "omit",
          referrerPolicy: "no-referrer",
        });
        if (controller.signal.aborted) throw new ProjectApiError("unavailable");
        if (!ok.has(response.status)) {
          const code: ProjectErrorCode =
            (
              {
                401: "unauthorized",
                403: "forbidden",
                404: "not_found",
                409: "conflict",
                413: "invalid_request",
                415: "invalid_request",
                422: "invalid_request",
              } as Record<number, ProjectErrorCode>
            )[response.status] ?? "unavailable";
          void response.body?.cancel().catch(() => undefined);
          throw new ProjectApiError(code);
        }
        try {
          return await boundedJson(response, controller.signal);
        } catch {
          throw new ProjectApiError("invalid_response");
        }
      })();
      return await Promise.race([operation, deadline]);
    } catch (error) {
      throw error instanceof ProjectApiError
        ? error
        : new ProjectApiError("unavailable");
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }

  return {
    async transfer(params) {
      if (
        !isIdentifier(params.operationId) ||
        !isIdentifier(params.projectId) ||
        !isIdentifier(params.releaseId) ||
        !isDigest(params.packageDigest) ||
        !positive(params.sourceRevision) ||
        !isIdentifier(params.targetOperationId) ||
        !isIdentifier(params.targetEnvironmentId) ||
        params.targetEnvironmentId === environmentId
      )
        throw new ProjectApiError("invalid_request");
      const value = await requestJson("/package-transfers", {
        method: "POST",
        body: JSON.stringify({
          operation_id: params.operationId,
          project_id: params.projectId,
          release_id: params.releaseId,
          package_digest: params.packageDigest,
          source_revision: params.sourceRevision,
          target_operation_id: params.targetOperationId,
          target_environment_id: params.targetEnvironmentId,
        }),
        ok: new Set([201]),
      });
      try {
        const receipt = parseReceipt(value);
        if (
          receipt.operation_id !== params.operationId ||
          receipt.project_id !== params.projectId ||
          receipt.release_id !== params.releaseId ||
          receipt.package_digest !== params.packageDigest ||
          receipt.source_revision !== params.sourceRevision ||
          receipt.target_operation_id !== params.targetOperationId ||
          receipt.target_environment_id !== params.targetEnvironmentId ||
          receipt.source_environment_id !== environmentId ||
          receipt.source_organization_id !== organizationId
        )
          throw new Error();
        return receipt;
      } catch {
        throw new ProjectApiError("invalid_response");
      }
    },

    async getTransfer(operationId) {
      if (!isIdentifier(operationId))
        throw new ProjectApiError("invalid_request");
      const value = await requestJson(
        `/package-transfers/${encodeURIComponent(operationId)}`,
        { method: "GET" },
      );
      try {
        const receipt = parseReceipt(value);
        if (
          receipt.operation_id !== operationId ||
          receipt.source_environment_id !== environmentId ||
          receipt.source_organization_id !== organizationId
        )
          throw new Error();
        return receipt;
      } catch {
        throw new ProjectApiError("invalid_response");
      }
    },
  };
}
