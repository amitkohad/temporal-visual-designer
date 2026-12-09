/** Signed Dev HTTP connection + mock-fixture client. Tokens stay in Authorization. */
import {
  ProjectApiError,
  isIdentifier,
  isObject,
  type JsonObject,
  type JsonValue,
  type ProjectConnection,
  type ProjectErrorCode,
} from "./project-api";

export type HttpMethod =
  | "GET"
  | "HEAD"
  | "POST"
  | "PUT"
  | "PATCH"
  | "DELETE"
  | "OPTIONS";

export type HttpAuthKind = "none" | "auth_header" | "oauth";
export type HttpConnectorVersion = "1.0.0" | "1.1.0";

export interface ConnectionMetadata {
  connection_id: string;
  connection_revision: string;
  revision: number;
  connector_type: "http";
  connector_version: HttpConnectorVersion;
  definition_digest: string;
  has_secret_reference: boolean;
  actor_id: string;
  created_at: string;
  /** Present on 1.1.0 auth-aware revisions; omitted for legacy 1.0.0. */
  auth_kind?: HttpAuthKind;
}

export interface ConnectionPage {
  items: ConnectionMetadata[];
  next_before_revision: number | null;
}

export interface HTTPConnectionWrite {
  connector_type: "http";
  connector_version: HttpConnectorVersion;
  base_origin: string;
  allowed_origins: string[];
  secret_reference?: string | null;
  auth_kind?: HttpAuthKind;
  auth_header_name?: string | null;
  oauth_token_url?: string | null;
  oauth_client_id?: string | null;
  oauth_scopes?: string[] | null;
}

export interface HTTPMockFixtureWrite {
  method: HttpMethod;
  path: string;
  json_body?: JsonObject | null;
  status_code: number;
  response_json_body?: JsonObject | null;
}

export interface HTTPMockFixtureMetadata {
  connection_id: string;
  connection_revision: string;
  fixture_digest: string;
  stored_bytes: number;
}

export interface HTTPMockFixturePage {
  items: HTTPMockFixtureMetadata[];
  next_after_connection_id: string | null;
  next_after_connection_revision: string | null;
}

export interface ConnectionPickOption {
  connection_id: string;
  connection_revision: string;
  label: string;
  fixture_digest?: string;
}

export interface EmailConnectionMetadata {
  connection_id: string;
  connection_revision: string;
  revision: number;
  connector_type: "email";
  connector_version: "1.0.0";
  transport: "smtp_tls";
  definition_digest: string;
  has_secret_reference: boolean;
  actor_id: string;
  created_at: string;
}

export interface EmailConnectionPage {
  items: EmailConnectionMetadata[];
  next_before_revision: number | null;
}

export interface EmailConnectionWrite {
  connector_type: "email";
  connector_version: "1.0.0";
  transport: "smtp_tls";
  smtp_host: string;
  port: number;
  sender: string;
  allowed_recipient_domains: string[];
  secret_reference?: string | null;
}

export type SqlDriver = "postgres" | "mysql" | "sqlite" | "mssql";

export interface SQLConnectionMetadata {
  connection_id: string;
  connection_revision: string;
  revision: number;
  connector_type: "sql";
  connector_version: "1.0.0";
  driver: SqlDriver;
  definition_digest: string;
  has_secret_reference: boolean;
  actor_id: string;
  created_at: string;
}

export interface SQLConnectionPage {
  items: SQLConnectionMetadata[];
  next_before_revision: number | null;
}

export interface SQLConnectionWrite {
  connector_type: "sql";
  connector_version: "1.0.0";
  driver: SqlDriver;
  host: string;
  port: number;
  database: string;
  secret_reference?: string | null;
}

export interface SQLMockFixtureWrite {
  statement: string;
  parameters?: JsonObject | JsonValue[] | null;
  row_count: number;
  columns: string[];
  max_rows?: number;
  max_cell_chars?: number;
}

export interface SQLMockFixtureMetadata {
  connection_id: string;
  connection_revision: string;
  fixture_digest: string;
  stored_bytes: number;
}

export type SqlExecuteStatus =
  | "applied"
  | "already_applied"
  | "rejected"
  | "ambiguous";

export interface SQLExecuteMockFixtureWrite {
  statement: string;
  parameters?: JsonObject | JsonValue[] | null;
  status: SqlExecuteStatus;
  rows_affected: number;
  idempotency_key?: string | null;
  max_rows_affected?: number;
}

export interface SQLExecuteMockFixtureMetadata {
  connection_id: string;
  connection_revision: string;
  fixture_digest: string;
  stored_bytes: number;
}

export interface ConnectionClient {
  putConnection(
    connectionId: string,
    revision: string,
    body: HTTPConnectionWrite,
  ): Promise<ConnectionMetadata>;
  getConnection(
    connectionId: string,
    revision: string,
  ): Promise<ConnectionMetadata>;
  listConnectionRevisions(
    connectionId: string,
    limit?: number,
    beforeRevision?: number | null,
  ): Promise<ConnectionPage>;
  putEmailConnection(
    connectionId: string,
    revision: string,
    body: EmailConnectionWrite,
  ): Promise<EmailConnectionMetadata>;
  getEmailConnection(
    connectionId: string,
    revision: string,
  ): Promise<EmailConnectionMetadata>;
  listEmailConnectionRevisions(
    connectionId: string,
    limit?: number,
    beforeRevision?: number | null,
  ): Promise<EmailConnectionPage>;
  putSqlConnection(
    connectionId: string,
    revision: string,
    body: SQLConnectionWrite,
  ): Promise<SQLConnectionMetadata>;
  getSqlConnection(
    connectionId: string,
    revision: string,
  ): Promise<SQLConnectionMetadata>;
  listSqlConnectionRevisions(
    connectionId: string,
    limit?: number,
    beforeRevision?: number | null,
  ): Promise<SQLConnectionPage>;
  putSqlMockFixture(
    connectionId: string,
    revision: string,
    body: SQLMockFixtureWrite,
  ): Promise<SQLMockFixtureMetadata>;
  listSqlMockFixtures(
    connectionId?: string | null,
    limit?: number,
  ): Promise<SQLMockFixtureMetadata[]>;
  putSqlExecuteMockFixture(
    connectionId: string,
    revision: string,
    body: SQLExecuteMockFixtureWrite,
  ): Promise<SQLExecuteMockFixtureMetadata>;
  listSqlExecuteMockFixtures(
    connectionId?: string | null,
    limit?: number,
  ): Promise<SQLExecuteMockFixtureMetadata[]>;
  putMockFixture(
    connectionId: string,
    revision: string,
    body: HTTPMockFixtureWrite,
  ): Promise<HTTPMockFixtureMetadata>;
  getMockFixture(
    connectionId: string,
    revision: string,
  ): Promise<HTTPMockFixtureMetadata>;
  listMockFixtures(
    limit?: number,
    after?: { connection_id: string; connection_revision: string } | null,
  ): Promise<HTTPMockFixturePage>;
}

const MAX_BYTES = 6 * 1024 * 1024;
const METHODS = new Set<HttpMethod>([
  "GET",
  "HEAD",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "OPTIONS",
]);

function positive(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function isDigest(value: unknown): value is string {
  return typeof value === "string" && /^sha256:[a-f0-9]{64}$/.test(value);
}

function parseScope(
  value: unknown,
  organizationId: string,
  environmentId: string,
): void {
  if (
    !isObject(value) ||
    value.organization_id !== organizationId ||
    value.environment_id !== environmentId
  )
    throw new Error();
}

function parseConnectionMetadata(
  value: unknown,
  organizationId: string,
  environmentId: string,
): ConnectionMetadata {
  if (
    !isObject(value) ||
    !isIdentifier(value.connection_id) ||
    !isIdentifier(value.connection_revision) ||
    !positive(value.revision) ||
    value.connector_type !== "http" ||
    (value.connector_version !== "1.0.0" &&
      value.connector_version !== "1.1.0") ||
    !isDigest(value.definition_digest) ||
    typeof value.has_secret_reference !== "boolean" ||
    !isIdentifier(value.actor_id) ||
    typeof value.created_at !== "string" ||
    value.created_at.length < 1 ||
    value.created_at.length > 64
  )
    throw new Error();
  const authKind = value.auth_kind;
  if (
    authKind !== undefined &&
    authKind !== "none" &&
    authKind !== "auth_header" &&
    authKind !== "oauth"
  )
    throw new Error();
  if (value.connector_version === "1.0.0" && authKind !== undefined)
    throw new Error();
  if (value.connector_version === "1.1.0" && authKind === undefined)
    throw new Error();
  parseScope(value.scope, organizationId, environmentId);
  return {
    connection_id: value.connection_id,
    connection_revision: value.connection_revision,
    revision: value.revision,
    connector_type: "http",
    connector_version: value.connector_version,
    definition_digest: value.definition_digest,
    has_secret_reference: value.has_secret_reference,
    actor_id: value.actor_id,
    created_at: value.created_at,
    ...(authKind !== undefined ? { auth_kind: authKind } : {}),
  };
}

function parseEmailConnectionMetadata(
  value: unknown,
  organizationId: string,
  environmentId: string,
): EmailConnectionMetadata {
  if (
    !isObject(value) ||
    !isIdentifier(value.connection_id) ||
    !isIdentifier(value.connection_revision) ||
    !positive(value.revision) ||
    value.connector_type !== "email" ||
    value.connector_version !== "1.0.0" ||
    value.transport !== "smtp_tls" ||
    !isDigest(value.definition_digest) ||
    typeof value.has_secret_reference !== "boolean" ||
    !isIdentifier(value.actor_id) ||
    typeof value.created_at !== "string" ||
    value.created_at.length < 1 ||
    value.created_at.length > 64
  )
    throw new Error();
  parseScope(value.scope, organizationId, environmentId);
  return {
    connection_id: value.connection_id,
    connection_revision: value.connection_revision,
    revision: value.revision,
    connector_type: "email",
    connector_version: "1.0.0",
    transport: "smtp_tls",
    definition_digest: value.definition_digest,
    has_secret_reference: value.has_secret_reference,
    actor_id: value.actor_id,
    created_at: value.created_at,
  };
}

const SQL_DRIVERS = new Set<SqlDriver>([
  "postgres",
  "mysql",
  "sqlite",
  "mssql",
]);

function parseSqlConnectionMetadata(
  value: unknown,
  organizationId: string,
  environmentId: string,
): SQLConnectionMetadata {
  if (
    !isObject(value) ||
    !isIdentifier(value.connection_id) ||
    !isIdentifier(value.connection_revision) ||
    !positive(value.revision) ||
    value.connector_type !== "sql" ||
    value.connector_version !== "1.0.0" ||
    typeof value.driver !== "string" ||
    !SQL_DRIVERS.has(value.driver as SqlDriver) ||
    !isDigest(value.definition_digest) ||
    typeof value.has_secret_reference !== "boolean" ||
    !isIdentifier(value.actor_id) ||
    typeof value.created_at !== "string" ||
    value.created_at.length < 1 ||
    value.created_at.length > 64
  )
    throw new Error();
  parseScope(value.scope, organizationId, environmentId);
  return {
    connection_id: value.connection_id,
    connection_revision: value.connection_revision,
    revision: value.revision,
    connector_type: "sql",
    connector_version: "1.0.0",
    driver: value.driver as SqlDriver,
    definition_digest: value.definition_digest,
    has_secret_reference: value.has_secret_reference,
    actor_id: value.actor_id,
    created_at: value.created_at,
  };
}

function parseSqlFixtureMetadata(
  value: unknown,
  organizationId: string,
  environmentId: string,
): SQLMockFixtureMetadata {
  if (
    !isObject(value) ||
    !isIdentifier(value.connection_id) ||
    !isIdentifier(value.connection_revision) ||
    !isDigest(value.fixture_digest) ||
    !positive(value.stored_bytes)
  )
    throw new Error();
  if (isObject(value.scope))
    parseScope(value.scope, organizationId, environmentId);
  return {
    connection_id: value.connection_id,
    connection_revision: value.connection_revision,
    fixture_digest: value.fixture_digest,
    stored_bytes: value.stored_bytes as number,
  };
}

const SQL_EXECUTE_STATUSES = new Set<SqlExecuteStatus>([
  "applied",
  "already_applied",
  "rejected",
  "ambiguous",
]);

function parseSqlExecuteFixtureMetadata(
  value: unknown,
  organizationId: string,
  environmentId: string,
): SQLExecuteMockFixtureMetadata {
  if (
    !isObject(value) ||
    !isIdentifier(value.connection_id) ||
    !isIdentifier(value.connection_revision) ||
    !isDigest(value.fixture_digest) ||
    !positive(value.stored_bytes)
  )
    throw new Error();
  if (isObject(value.scope))
    parseScope(value.scope, organizationId, environmentId);
  return {
    connection_id: value.connection_id,
    connection_revision: value.connection_revision,
    fixture_digest: value.fixture_digest,
    stored_bytes: value.stored_bytes as number,
  };
}

const DNS_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const EMAIL_LOCAL =
  /^[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/;

/** Validate a qualified ASCII DNS hostname (no IP, no port, no lookup). */
export function validateSmtpHost(value: string): string | null {
  if (
    typeof value !== "string" ||
    value.trim().length < 1 ||
    value.trim().length > 253
  )
    return "Enter a DNS-style SMTP hostname.";
  const host = value.trim().toLowerCase();
  if (
    !host.includes(".") ||
    host.endsWith(".") ||
    host.includes(":") ||
    host.includes("/") ||
    /^\d{1,3}(\.\d{1,3}){3}$/.test(host) ||
    !/[a-z]/.test(host)
  )
    return "SMTP host must be a qualified DNS name (no IP literals or ports).";
  const labels = host.split(".");
  if (labels.some((label) => !DNS_LABEL.test(label)))
    return "SMTP host labels must be DNS-safe ASCII.";
  return null;
}

/** Loose ASCII mailbox subset; does not claim full RFC compliance. */
export function validateSenderEmail(value: string): string | null {
  if (typeof value !== "string" || value.length < 3 || value.length > 254)
    return "Enter a sender mailbox (local@domain).";
  const trimmed = value.trim();
  const at = trimmed.lastIndexOf("@");
  if (at < 1) return "Sender must look like local@domain.";
  const local = trimmed.slice(0, at);
  const domain = trimmed.slice(at + 1);
  if (local.length > 64 || !EMAIL_LOCAL.test(local))
    return "Sender local-part uses an unsupported character set.";
  if (validateSmtpHost(domain))
    return "Sender domain must be a qualified DNS name.";
  return null;
}

/** Exact recipient domain label (no wildcards). */
export function validateRecipientDomain(value: string): string | null {
  return validateSmtpHost(value)
    ? "Recipient domains must be exact qualified DNS names (no wildcards)."
    : null;
}

export function validateEmailConnectionWrite(
  body: EmailConnectionWrite,
): string | null {
  if (
    body.connector_type !== "email" ||
    body.connector_version !== "1.0.0" ||
    body.transport !== "smtp_tls"
  )
    return "Email connections use connector email/1.0.0 over smtp_tls.";
  const hostIssue = validateSmtpHost(body.smtp_host);
  if (hostIssue) return hostIssue;
  if (!Number.isSafeInteger(body.port) || body.port < 1 || body.port > 65535)
    return "Port must be an integer from 1 to 65535.";
  const senderIssue = validateSenderEmail(body.sender);
  if (senderIssue) return senderIssue;
  if (
    !Array.isArray(body.allowed_recipient_domains) ||
    body.allowed_recipient_domains.length < 1 ||
    body.allowed_recipient_domains.length > 50
  )
    return "Provide 1–50 allowed recipient domains.";
  const seen = new Set<string>();
  for (const domain of body.allowed_recipient_domains) {
    const issue = validateRecipientDomain(domain);
    if (issue) return issue;
    const key = domain.trim().toLowerCase();
    if (seen.has(key)) return "Recipient domains must be unique.";
    seen.add(key);
  }
  if (
    body.secret_reference != null &&
    body.secret_reference !== "" &&
    !isIdentifier(body.secret_reference)
  )
    return "Secret reference must be an opaque identifier label.";
  return null;
}

function parseFixtureMetadata(
  value: unknown,
  organizationId: string,
  environmentId: string,
): HTTPMockFixtureMetadata {
  if (
    !isObject(value) ||
    !isIdentifier(value.connection_id) ||
    !isIdentifier(value.connection_revision) ||
    !isDigest(value.fixture_digest) ||
    !positive(value.stored_bytes) ||
    value.stored_bytes > 12582912
  )
    throw new Error();
  parseScope(value.scope, organizationId, environmentId);
  return {
    connection_id: value.connection_id,
    connection_revision: value.connection_revision,
    fixture_digest: value.fixture_digest,
    stored_bytes: value.stored_bytes,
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

/** Validate HTTPS DNS origin shape without resolving DNS or dialing. */
export function validateHttpsOrigin(value: string): string | null {
  if (typeof value !== "string" || value.length < 8 || value.length > 2048)
    return "Enter an https:// DNS origin.";
  try {
    const url = new URL(value);
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      (url.pathname !== "/" && url.pathname !== "") ||
      url.search ||
      url.hash ||
      !url.hostname ||
      url.hostname.endsWith(".") ||
      !url.hostname.includes(".") ||
      url.hostname.length > 253
    )
      return "Origins must be https DNS hosts with no path, query, or credentials.";
    if (
      /^\d{1,3}(\.\d{1,3}){3}$/.test(url.hostname) ||
      url.hostname.includes(":")
    )
      return "IP literals are not allowed; use a DNS hostname.";
    return null;
  } catch {
    return "Enter a valid https:// DNS origin.";
  }
}

export function validateMockFixtureWrite(
  body: HTTPMockFixtureWrite,
): string | null {
  if (!METHODS.has(body.method)) return "Choose a supported HTTP method.";
  if (
    typeof body.path !== "string" ||
    !body.path.startsWith("/") ||
    body.path.startsWith("//") ||
    body.path.length > 4096
  )
    return "Path must be origin-relative and start with a single /.";
  if (
    !Number.isSafeInteger(body.status_code) ||
    body.status_code < 200 ||
    body.status_code > 599
  )
    return "Status code must be an integer from 200 to 599.";
  if (
    (body.method === "GET" || body.method === "HEAD") &&
    body.json_body != null
  )
    return "GET and HEAD cannot include a JSON request body.";
  if (
    (body.method === "HEAD" ||
      body.status_code === 204 ||
      body.status_code === 304) &&
    body.response_json_body != null
  )
    return "This response cannot include a JSON body.";
  return null;
}

export function pickOptionsFromFixtures(
  fixtures: HTTPMockFixtureMetadata[],
): ConnectionPickOption[] {
  return fixtures.map((item) => ({
    connection_id: item.connection_id,
    connection_revision: item.connection_revision,
    fixture_digest: item.fixture_digest,
    label: `${item.connection_id} / ${item.connection_revision} · mock ${item.fixture_digest.slice(0, 18)}…`,
  }));
}

export function pickOptionsFromRevisions(
  items: ConnectionMetadata[],
): ConnectionPickOption[] {
  return items.map((item) => ({
    connection_id: item.connection_id,
    connection_revision: item.connection_revision,
    label: `${item.connection_id} / ${item.connection_revision} · rev ${item.revision}`,
  }));
}

export function pickOptionsFromEmailRevisions(
  items: EmailConnectionMetadata[],
): ConnectionPickOption[] {
  return items.map((item) => ({
    connection_id: item.connection_id,
    connection_revision: item.connection_revision,
    label: `${item.connection_id} / ${item.connection_revision} · email rev ${item.revision}`,
  }));
}

export function pickOptionsFromSqlFixtures(
  fixtures: SQLMockFixtureMetadata[],
): ConnectionPickOption[] {
  return fixtures.map((item) => ({
    connection_id: item.connection_id,
    connection_revision: item.connection_revision,
    fixture_digest: item.fixture_digest,
    label: `${item.connection_id} / ${item.connection_revision} · sql mock ${item.fixture_digest.slice(0, 18)}…`,
  }));
}

export function pickOptionsFromSqlExecuteFixtures(
  fixtures: SQLExecuteMockFixtureMetadata[],
): ConnectionPickOption[] {
  return fixtures.map((item) => ({
    connection_id: item.connection_id,
    connection_revision: item.connection_revision,
    fixture_digest: item.fixture_digest,
    label: `${item.connection_id} / ${item.connection_revision} · sql execute mock ${item.fixture_digest.slice(0, 18)}…`,
  }));
}

export function mergePickOptions(
  ...groups: ConnectionPickOption[][]
): ConnectionPickOption[] {
  const seen = new Set<string>();
  const out: ConnectionPickOption[] = [];
  for (const group of groups) {
    for (const item of group) {
      const key = `${item.connection_id}\0${item.connection_revision}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(item);
    }
  }
  return out;
}

export function createConnectionClient(
  connection: ProjectConnection,
  fetcher: typeof fetch = fetch,
): ConnectionClient {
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
  const root = `/api/v1/organizations/${organizationId}/environments/${environmentId}`;

  async function request(
    path: string,
    method: "GET" | "PUT" = "GET",
    body?: string,
  ): Promise<unknown> {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new ProjectApiError("unavailable"));
      }, 10000);
    });
    try {
      const operation = (async () => {
        const response = await fetcher(root + path, {
          method,
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: "application/json",
            ...(body === undefined
              ? {}
              : { "Content-Type": "application/json" }),
          },
          ...(body === undefined ? {} : { body }),
          signal: controller.signal,
          redirect: "error",
          cache: "no-store",
          credentials: "omit",
          referrerPolicy: "no-referrer",
        });
        if (controller.signal.aborted) throw new ProjectApiError("unavailable");
        if (!response.ok) {
          const code: ProjectErrorCode =
            (
              {
                401: "unauthorized",
                403: "forbidden",
                404: "not_found",
                409: "conflict",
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
    async putConnection(connectionId, revision, body) {
      if (!isIdentifier(connectionId) || !isIdentifier(revision))
        throw new ProjectApiError("invalid_request");
      if (validateHttpsOrigin(body.base_origin))
        throw new ProjectApiError("invalid_request");
      const version = body.connector_version ?? "1.0.0";
      const payload: JsonObject = {
        connector_type: "http",
        connector_version: version,
        base_origin: body.base_origin,
        allowed_origins: body.allowed_origins,
      };
      if (body.secret_reference != null && body.secret_reference !== "") {
        if (!isIdentifier(body.secret_reference))
          throw new ProjectApiError("invalid_request");
        payload.secret_reference = body.secret_reference;
      }
      if (version === "1.1.0") {
        if (
          body.auth_kind !== "none" &&
          body.auth_kind !== "auth_header" &&
          body.auth_kind !== "oauth"
        )
          throw new ProjectApiError("invalid_request");
        payload.auth_kind = body.auth_kind;
        if (body.auth_header_name != null && body.auth_header_name !== "") {
          if (body.auth_header_name !== "Authorization")
            throw new ProjectApiError("invalid_request");
          payload.auth_header_name = body.auth_header_name;
        }
        if (body.auth_kind === "oauth") {
          if (
            typeof body.oauth_token_url !== "string" ||
            typeof body.oauth_client_id !== "string" ||
            !isIdentifier(body.oauth_client_id)
          )
            throw new ProjectApiError("invalid_request");
          payload.oauth_token_url = body.oauth_token_url;
          payload.oauth_client_id = body.oauth_client_id;
          if (body.oauth_scopes != null) {
            if (
              !Array.isArray(body.oauth_scopes) ||
              body.oauth_scopes.length > 16 ||
              body.oauth_scopes.some(
                (scope) => typeof scope !== "string" || !scope.trim(),
              )
            )
              throw new ProjectApiError("invalid_request");
            payload.oauth_scopes = body.oauth_scopes;
          }
        }
      }
      const value = await request(
        `/connections/${connectionId}/revisions/${revision}`,
        "PUT",
        JSON.stringify(payload),
      );
      try {
        return parseConnectionMetadata(value, organizationId, environmentId);
      } catch {
        throw new ProjectApiError("invalid_response");
      }
    },
    async getConnection(connectionId, revision) {
      if (!isIdentifier(connectionId) || !isIdentifier(revision))
        throw new ProjectApiError("invalid_request");
      const value = await request(
        `/connections/${connectionId}/revisions/${revision}`,
      );
      try {
        return parseConnectionMetadata(value, organizationId, environmentId);
      } catch {
        throw new ProjectApiError("invalid_response");
      }
    },
    async listConnectionRevisions(
      connectionId,
      limit = 25,
      beforeRevision = null,
    ) {
      if (
        !isIdentifier(connectionId) ||
        !Number.isSafeInteger(limit) ||
        limit < 1 ||
        limit > 50 ||
        (beforeRevision != null && !positive(beforeRevision))
      )
        throw new ProjectApiError("invalid_request");
      const query =
        `?limit=${limit}` +
        (beforeRevision == null ? "" : `&before_revision=${beforeRevision}`);
      const value = await request(
        `/connections/${connectionId}/revisions${query}`,
      );
      try {
        if (
          !isObject(value) ||
          !Array.isArray(value.items) ||
          value.items.length > 50 ||
          !(
            value.next_before_revision === null ||
            positive(value.next_before_revision)
          )
        )
          throw new Error();
        return {
          items: value.items.map((item) =>
            parseConnectionMetadata(item, organizationId, environmentId),
          ),
          next_before_revision: value.next_before_revision,
        };
      } catch {
        throw new ProjectApiError("invalid_response");
      }
    },
    async putEmailConnection(connectionId, revision, body) {
      if (!isIdentifier(connectionId) || !isIdentifier(revision))
        throw new ProjectApiError("invalid_request");
      if (validateEmailConnectionWrite(body))
        throw new ProjectApiError("invalid_request");
      const payload: JsonObject = {
        connector_type: "email",
        connector_version: "1.0.0",
        transport: "smtp_tls",
        smtp_host: body.smtp_host,
        port: body.port,
        sender: body.sender,
        allowed_recipient_domains: body.allowed_recipient_domains,
      };
      if (body.secret_reference != null && body.secret_reference !== "") {
        if (!isIdentifier(body.secret_reference))
          throw new ProjectApiError("invalid_request");
        payload.secret_reference = body.secret_reference;
      }
      const value = await request(
        `/email-connections/${connectionId}/revisions/${revision}`,
        "PUT",
        JSON.stringify(payload),
      );
      try {
        return parseEmailConnectionMetadata(
          value,
          organizationId,
          environmentId,
        );
      } catch {
        throw new ProjectApiError("invalid_response");
      }
    },
    async getEmailConnection(connectionId, revision) {
      if (!isIdentifier(connectionId) || !isIdentifier(revision))
        throw new ProjectApiError("invalid_request");
      const value = await request(
        `/email-connections/${connectionId}/revisions/${revision}`,
      );
      try {
        return parseEmailConnectionMetadata(
          value,
          organizationId,
          environmentId,
        );
      } catch {
        throw new ProjectApiError("invalid_response");
      }
    },
    async listEmailConnectionRevisions(
      connectionId,
      limit = 25,
      beforeRevision = null,
    ) {
      if (
        !isIdentifier(connectionId) ||
        !Number.isSafeInteger(limit) ||
        limit < 1 ||
        limit > 50 ||
        (beforeRevision != null && !positive(beforeRevision))
      )
        throw new ProjectApiError("invalid_request");
      const query =
        `?limit=${limit}` +
        (beforeRevision == null ? "" : `&before_revision=${beforeRevision}`);
      const value = await request(
        `/email-connections/${connectionId}/revisions${query}`,
      );
      try {
        if (
          !isObject(value) ||
          !Array.isArray(value.items) ||
          value.items.length > 50 ||
          !(
            value.next_before_revision === null ||
            positive(value.next_before_revision)
          )
        )
          throw new Error();
        return {
          items: value.items.map((item) =>
            parseEmailConnectionMetadata(item, organizationId, environmentId),
          ),
          next_before_revision: value.next_before_revision,
        };
      } catch {
        throw new ProjectApiError("invalid_response");
      }
    },
    async putSqlConnection(connectionId, revision, body) {
      if (!isIdentifier(connectionId) || !isIdentifier(revision))
        throw new ProjectApiError("invalid_request");
      if (
        body.connector_type !== "sql" ||
        body.connector_version !== "1.0.0" ||
        !SQL_DRIVERS.has(body.driver) ||
        typeof body.host !== "string" ||
        typeof body.database !== "string" ||
        !Number.isSafeInteger(body.port)
      )
        throw new ProjectApiError("invalid_request");
      const payload: JsonObject = {
        connector_type: "sql",
        connector_version: "1.0.0",
        driver: body.driver,
        host: body.host,
        port: body.port,
        database: body.database,
      };
      if (body.secret_reference != null && body.secret_reference !== "") {
        if (!isIdentifier(body.secret_reference))
          throw new ProjectApiError("invalid_request");
        payload.secret_reference = body.secret_reference;
      }
      const value = await request(
        `/sql-connections/${connectionId}/revisions/${revision}`,
        "PUT",
        JSON.stringify(payload),
      );
      try {
        return parseSqlConnectionMetadata(value, organizationId, environmentId);
      } catch {
        throw new ProjectApiError("invalid_response");
      }
    },
    async getSqlConnection(connectionId, revision) {
      if (!isIdentifier(connectionId) || !isIdentifier(revision))
        throw new ProjectApiError("invalid_request");
      const value = await request(
        `/sql-connections/${connectionId}/revisions/${revision}`,
      );
      try {
        return parseSqlConnectionMetadata(value, organizationId, environmentId);
      } catch {
        throw new ProjectApiError("invalid_response");
      }
    },
    async listSqlConnectionRevisions(
      connectionId,
      limit = 25,
      beforeRevision = null,
    ) {
      if (
        !isIdentifier(connectionId) ||
        !Number.isSafeInteger(limit) ||
        limit < 1 ||
        limit > 50 ||
        (beforeRevision != null && !positive(beforeRevision))
      )
        throw new ProjectApiError("invalid_request");
      const query =
        `?limit=${limit}` +
        (beforeRevision == null ? "" : `&before_revision=${beforeRevision}`);
      const value = await request(
        `/sql-connections/${connectionId}/revisions${query}`,
      );
      try {
        if (
          !isObject(value) ||
          !Array.isArray(value.items) ||
          value.items.length > 50 ||
          !(
            value.next_before_revision === null ||
            positive(value.next_before_revision)
          )
        )
          throw new Error();
        return {
          items: value.items.map((item) =>
            parseSqlConnectionMetadata(item, organizationId, environmentId),
          ),
          next_before_revision: value.next_before_revision,
        };
      } catch {
        throw new ProjectApiError("invalid_response");
      }
    },
    async putSqlMockFixture(connectionId, revision, body) {
      if (!isIdentifier(connectionId) || !isIdentifier(revision))
        throw new ProjectApiError("invalid_request");
      if (
        typeof body.statement !== "string" ||
        !Array.isArray(body.columns) ||
        !Number.isSafeInteger(body.row_count)
      )
        throw new ProjectApiError("invalid_request");
      const payload: JsonObject = {
        statement: body.statement,
        parameters: (body.parameters ?? {}) as JsonValue,
        row_count: body.row_count,
        columns: body.columns,
      };
      if (body.max_rows != null) payload.max_rows = body.max_rows;
      if (body.max_cell_chars != null)
        payload.max_cell_chars = body.max_cell_chars;
      const value = await request(
        `/sql-connections/${connectionId}/revisions/${revision}/mock-fixture`,
        "PUT",
        JSON.stringify(payload),
      );
      try {
        return parseSqlFixtureMetadata(value, organizationId, environmentId);
      } catch {
        throw new ProjectApiError("invalid_response");
      }
    },
    async listSqlMockFixtures(connectionId = null, limit = 50) {
      if (
        !Number.isSafeInteger(limit) ||
        limit < 1 ||
        limit > 50 ||
        (connectionId != null && !isIdentifier(connectionId))
      )
        throw new ProjectApiError("invalid_request");
      const params = new URLSearchParams({ limit: String(limit) });
      if (connectionId) params.set("connection_id", connectionId);
      const value = await request(
        `/sql-connections/mock-fixtures?${params.toString()}`,
      );
      try {
        if (!Array.isArray(value) || value.length > 50) throw new Error();
        return value.map((item) =>
          parseSqlFixtureMetadata(item, organizationId, environmentId),
        );
      } catch {
        throw new ProjectApiError("invalid_response");
      }
    },
    async putSqlExecuteMockFixture(connectionId, revision, body) {
      if (!isIdentifier(connectionId) || !isIdentifier(revision))
        throw new ProjectApiError("invalid_request");
      if (
        typeof body.statement !== "string" ||
        typeof body.status !== "string" ||
        !SQL_EXECUTE_STATUSES.has(body.status) ||
        !Number.isSafeInteger(body.rows_affected) ||
        body.rows_affected < 0
      )
        throw new ProjectApiError("invalid_request");
      const payload: JsonObject = {
        statement: body.statement,
        parameters: (body.parameters ?? {}) as JsonValue,
        status: body.status,
        rows_affected: body.rows_affected,
      };
      if (body.idempotency_key != null && body.idempotency_key !== "")
        payload.idempotency_key = body.idempotency_key;
      if (body.max_rows_affected != null)
        payload.max_rows_affected = body.max_rows_affected;
      const value = await request(
        `/sql-connections/${connectionId}/revisions/${revision}/execute-mock-fixture`,
        "PUT",
        JSON.stringify(payload),
      );
      try {
        return parseSqlExecuteFixtureMetadata(
          value,
          organizationId,
          environmentId,
        );
      } catch {
        throw new ProjectApiError("invalid_response");
      }
    },
    async listSqlExecuteMockFixtures(connectionId = null, limit = 50) {
      if (
        !Number.isSafeInteger(limit) ||
        limit < 1 ||
        limit > 50 ||
        (connectionId != null && !isIdentifier(connectionId))
      )
        throw new ProjectApiError("invalid_request");
      const params = new URLSearchParams({ limit: String(limit) });
      if (connectionId) params.set("connection_id", connectionId);
      const value = await request(
        `/sql-connections/execute-mock-fixtures?${params.toString()}`,
      );
      try {
        if (!Array.isArray(value) || value.length > 50) throw new Error();
        return value.map((item) =>
          parseSqlExecuteFixtureMetadata(item, organizationId, environmentId),
        );
      } catch {
        throw new ProjectApiError("invalid_response");
      }
    },
    async putMockFixture(connectionId, revision, body) {
      if (!isIdentifier(connectionId) || !isIdentifier(revision))
        throw new ProjectApiError("invalid_request");
      if (validateMockFixtureWrite(body))
        throw new ProjectApiError("invalid_request");
      const payload: JsonObject = {
        method: body.method,
        path: body.path,
        status_code: body.status_code,
        json_body: (body.json_body ?? null) as JsonValue,
        response_json_body: (body.response_json_body ?? null) as JsonValue,
      };
      const value = await request(
        `/connections/${connectionId}/revisions/${revision}/mock-fixture`,
        "PUT",
        JSON.stringify(payload),
      );
      try {
        return parseFixtureMetadata(value, organizationId, environmentId);
      } catch {
        throw new ProjectApiError("invalid_response");
      }
    },
    async getMockFixture(connectionId, revision) {
      if (!isIdentifier(connectionId) || !isIdentifier(revision))
        throw new ProjectApiError("invalid_request");
      const value = await request(
        `/connections/${connectionId}/revisions/${revision}/mock-fixture`,
      );
      try {
        return parseFixtureMetadata(value, organizationId, environmentId);
      } catch {
        throw new ProjectApiError("invalid_response");
      }
    },
    async listMockFixtures(limit = 25, after = null) {
      if (
        !Number.isSafeInteger(limit) ||
        limit < 1 ||
        limit > 50 ||
        (after != null &&
          (!isIdentifier(after.connection_id) ||
            !isIdentifier(after.connection_revision)))
      )
        throw new ProjectApiError("invalid_request");
      const params = new URLSearchParams({ limit: String(limit) });
      if (after) {
        params.set("after_connection_id", after.connection_id);
        params.set("after_connection_revision", after.connection_revision);
      }
      const value = await request(`/mock-fixtures?${params.toString()}`);
      try {
        if (
          !isObject(value) ||
          !Array.isArray(value.items) ||
          value.items.length > 50 ||
          !(
            value.next_after_connection_id === null ||
            isIdentifier(value.next_after_connection_id)
          ) ||
          !(
            value.next_after_connection_revision === null ||
            isIdentifier(value.next_after_connection_revision)
          ) ||
          (value.next_after_connection_id === null) !==
            (value.next_after_connection_revision === null)
        )
          throw new Error();
        return {
          items: value.items.map((item) =>
            parseFixtureMetadata(item, organizationId, environmentId),
          ),
          next_after_connection_id: value.next_after_connection_id,
          next_after_connection_revision: value.next_after_connection_revision,
        };
      } catch {
        throw new ProjectApiError("invalid_response");
      }
    },
  };
}

export function createConnectionWrite(
  baseOrigin: string,
  allowedOrigins: string[],
  secretReference?: string,
  options?: {
    authKind?: HttpAuthKind;
    oauthTokenUrl?: string;
    oauthClientId?: string;
    oauthScopes?: string[];
  },
): HTTPConnectionWrite {
  const origins = [
    ...new Set(allowedOrigins.map((item) => item.trim()).filter(Boolean)),
  ];
  if (!origins.includes(baseOrigin.trim())) origins.unshift(baseOrigin.trim());
  const authKind = options?.authKind;
  if (!authKind) {
    return {
      connector_type: "http",
      connector_version: "1.0.0",
      base_origin: baseOrigin.trim(),
      allowed_origins: origins,
      ...(secretReference && secretReference.trim()
        ? { secret_reference: secretReference.trim() }
        : {}),
    };
  }
  const body: HTTPConnectionWrite = {
    connector_type: "http",
    connector_version: "1.1.0",
    base_origin: baseOrigin.trim(),
    allowed_origins: origins,
    auth_kind: authKind,
  };
  if (authKind !== "none" && secretReference && secretReference.trim()) {
    body.secret_reference = secretReference.trim();
  }
  if (authKind === "oauth") {
    body.oauth_token_url = options?.oauthTokenUrl?.trim() || null;
    body.oauth_client_id = options?.oauthClientId?.trim() || null;
    if (options?.oauthScopes?.length)
      body.oauth_scopes = [...options.oauthScopes];
  }
  return body;
}

export function createEmailConnectionWrite(
  smtpHost: string,
  sender: string,
  allowedRecipientDomains: string[],
  options?: { port?: number; secretReference?: string },
): EmailConnectionWrite {
  const domains = [
    ...new Set(
      allowedRecipientDomains
        .map((item) => item.trim().toLowerCase())
        .filter(Boolean),
    ),
  ].sort();
  const at = sender.trim().lastIndexOf("@");
  const normalizedSender =
    at > 0
      ? `${sender.trim().slice(0, at)}@${sender
          .trim()
          .slice(at + 1)
          .toLowerCase()}`
      : sender.trim();
  return {
    connector_type: "email",
    connector_version: "1.0.0",
    transport: "smtp_tls",
    smtp_host: smtpHost.trim().toLowerCase(),
    port: options?.port ?? 465,
    sender: normalizedSender,
    allowed_recipient_domains: domains,
    ...(options?.secretReference && options.secretReference.trim()
      ? { secret_reference: options.secretReference.trim() }
      : {}),
  };
}
