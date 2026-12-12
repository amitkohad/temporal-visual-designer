/**
 * BindingRevision client (F09-T02b / T03 React slice).
 * Metadata-only PUT/GET/list against existing signed APIs.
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
export { ProjectApiError as BindingApiError };

export type ConnectorKind = "http" | "email" | "sql";

export interface ConnectionBindingEntry {
  declaration_name: string;
  connector_kind: ConnectorKind;
  connection_id: string;
  connection_revision: string;
  secret_reference?: string | null;
}

export interface BindingRevisionMetadata {
  project_id: string;
  binding_revision: string;
  revision: number;
  bindings_digest: string;
  actor_id: string;
  created_at: string;
}

export interface BindingRevisionPage {
  items: BindingRevisionMetadata[];
  next_before_revision: number | null;
}

export interface BindingRevisionWrite {
  connections: ConnectionBindingEntry[];
}

export interface BindingClient {
  putBinding(
    projectId: string,
    bindingRevision: string,
    write: BindingRevisionWrite,
  ): Promise<BindingRevisionMetadata>;
  getBinding(
    projectId: string,
    bindingRevision: string,
  ): Promise<BindingRevisionMetadata>;
  listBindings(
    projectId: string,
    limit?: number,
    beforeRevision?: number | null,
  ): Promise<BindingRevisionPage>;
}

const MAX_BYTES = 6 * 1024 * 1024;
const DIGEST = /^sha256:[a-f0-9]{64}$/;
const TIMESTAMP =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|\+00:00)$/;
const CONNECTOR_KINDS = new Set<ConnectorKind>(["http", "email", "sql"]);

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

function parseEntry(value: unknown): ConnectionBindingEntry {
  if (
    !isObject(value) ||
    !isIdentifier(value.declaration_name) ||
    typeof value.connector_kind !== "string" ||
    !CONNECTOR_KINDS.has(value.connector_kind as ConnectorKind) ||
    !isIdentifier(value.connection_id) ||
    !isIdentifier(value.connection_revision) ||
    !(
      value.secret_reference === undefined ||
      value.secret_reference === null ||
      isIdentifier(value.secret_reference)
    )
  )
    throw new Error();
  const entry: ConnectionBindingEntry = {
    declaration_name: value.declaration_name,
    connector_kind: value.connector_kind as ConnectorKind,
    connection_id: value.connection_id,
    connection_revision: value.connection_revision,
  };
  if (value.secret_reference !== undefined)
    entry.secret_reference = value.secret_reference as string | null;
  return entry;
}

function assertBoundedWrite(write: BindingRevisionWrite): void {
  if (!Array.isArray(write.connections) || write.connections.length > 100)
    throw new ProjectApiError("invalid_request");
  for (const entry of write.connections) parseEntry(entry);
  const encoded = JSON.stringify(write);
  if (encoded.length < 2 || encoded.length > 32 * 1024)
    throw new ProjectApiError("invalid_request");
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

function parseMetadata(value: unknown): BindingRevisionMetadata {
  if (
    !isObject(value) ||
    !isIdentifier(value.project_id) ||
    !isIdentifier(value.binding_revision) ||
    !positive(value.revision) ||
    !isDigest(value.bindings_digest) ||
    !isActorId(value.actor_id) ||
    !isTimestamp(value.created_at)
  )
    throw new Error();
  return {
    project_id: value.project_id,
    binding_revision: value.binding_revision,
    revision: value.revision,
    bindings_digest: value.bindings_digest,
    actor_id: value.actor_id,
    created_at: value.created_at,
  };
}

export function createBindingClient(
  connection: ProjectConnection,
  fetcher: typeof fetch = fetch,
): BindingClient {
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
      method: "GET" | "PUT";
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
    async putBinding(projectId, bindingRevision, write) {
      if (
        !isIdentifier(projectId) ||
        !isIdentifier(bindingRevision) ||
        !isObject(write)
      )
        throw new ProjectApiError("invalid_request");
      assertBoundedWrite(write);
      const value = await requestJson(
        `/projects/${encodeURIComponent(projectId)}/bindings/${encodeURIComponent(bindingRevision)}`,
        {
          method: "PUT",
          body: JSON.stringify(write satisfies BindingRevisionWrite),
          ok: new Set([201]),
        },
      );
      try {
        const metadata = parseMetadata(value);
        if (
          metadata.project_id !== projectId ||
          metadata.binding_revision !== bindingRevision
        )
          throw new Error();
        return metadata;
      } catch {
        throw new ProjectApiError("invalid_response");
      }
    },

    async getBinding(projectId, bindingRevision) {
      if (!isIdentifier(projectId) || !isIdentifier(bindingRevision))
        throw new ProjectApiError("invalid_request");
      const value = await requestJson(
        `/projects/${encodeURIComponent(projectId)}/bindings/${encodeURIComponent(bindingRevision)}`,
        { method: "GET" },
      );
      try {
        const metadata = parseMetadata(value);
        if (
          metadata.project_id !== projectId ||
          metadata.binding_revision !== bindingRevision
        )
          throw new Error();
        return metadata;
      } catch {
        throw new ProjectApiError("invalid_response");
      }
    },

    async listBindings(projectId, limit = 50, beforeRevision = null) {
      if (
        !isIdentifier(projectId) ||
        !positive(limit) ||
        limit > 100 ||
        (beforeRevision !== null &&
          beforeRevision !== undefined &&
          !positive(beforeRevision))
      )
        throw new ProjectApiError("invalid_request");
      const params = new URLSearchParams({ limit: String(limit) });
      if (beforeRevision != null)
        params.set("before_revision", String(beforeRevision));
      const value = await requestJson(
        `/projects/${encodeURIComponent(projectId)}/bindings?${params.toString()}`,
        { method: "GET" },
      );
      try {
        if (
          !isObject(value) ||
          !Array.isArray(value.items) ||
          value.items.length > 100 ||
          !(
            value.next_before_revision === null ||
            positive(value.next_before_revision)
          )
        )
          throw new Error();
        return {
          items: value.items.map(parseMetadata),
          next_before_revision: value.next_before_revision,
        };
      } catch {
        throw new ProjectApiError("invalid_response");
      }
    },
  };
}
