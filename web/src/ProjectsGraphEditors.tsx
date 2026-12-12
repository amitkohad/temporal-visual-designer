/** graph.v1 property editors for the connected Designer: HTTP step, decision rules, fork/join. */
import { useState } from "react";
import ConnectionPicker from "./ConnectionPicker";
import type { ConnectionPickOption } from "./connection-api";
import type {
  ConditionOperand,
  ConditionOperator,
  HttpMethod,
  JsonFieldMapping,
  ProjectDocument,
  ProjectNode,
} from "./model";
import {
  addDecisionRule,
  addParallelBranch,
  parallelRegions,
  parallelScope,
  removeDecisionRule,
  removeParallelBranch,
  retargetDecisionBranch,
  setApprovalAssignees,
  setApprovalOnReject,
  setDecisionDefaultPort,
  setHttpConfig,
  setJsonMapConfig,
  setSqlConfig,
  updateDecisionRule,
  type GraphEditResult,
  type RulePatch,
} from "./workflow-edit-graph";
import { setSqlExecuteConfig } from "./sql-execute-edit";
import { setDelayUntilConfig, setWaitSeconds } from "./workflow-edit";
import {
  CONDITION_OPERATORS,
  defaultDelayUntilConfig,
  delayUntilConfigProblem,
  formatRight,
  HTTP_METHODS,
  MAX_BRANCHES,
  MAX_RULES,
  MIN_BRANCHES,
  parseRightText,
} from "./workflow-edit-wire";
import { isObject } from "./project-api";

export type GraphRun = (
  operation: (document: ProjectDocument) => GraphEditResult,
  notice: string,
) => void;

const OPERATOR_LABELS: Record<ConditionOperator, string> = {
  eq: "equals",
  ne: "does not equal",
  gt: "greater than",
  gte: "at least",
  lt: "less than",
  lte: "at most",
  in: "is one of",
};

export function HttpStepEditor({
  node,
  options,
  disabled,
  run,
}: {
  node: ProjectNode;
  options: ConnectionPickOption[];
  disabled: boolean;
  run: GraphRun;
}) {
  const http = node.http!;
  const [connectionId, setConnectionId] = useState(http.connectionId);
  const [revision, setRevision] = useState(http.connectionRevision);
  const [digest, setDigest] = useState(http.fixtureDigest);
  const [method, setMethod] = useState<HttpMethod>(http.method);
  const [path, setPath] = useState(http.path);
  const [body, setBody] = useState(
    http.jsonBody === null ? "" : JSON.stringify(http.jsonBody, null, 2),
  );
  const [problem, setProblem] = useState("");
  const bodyBlocked = method === "GET" || method === "HEAD";

  function pick(id: string, nextRevision: string) {
    setConnectionId(id);
    setRevision(nextRevision);
    const match = options.find(
      (item) =>
        item.connection_id === id &&
        item.connection_revision === nextRevision &&
        item.fixture_digest,
    );
    if (match?.fixture_digest) setDigest(match.fixture_digest);
  }

  function submit(event: React.FormEvent) {
    event.preventDefault();
    let jsonBody: Record<string, unknown> | null = null;
    if (!bodyBlocked && body.trim() !== "") {
      try {
        const parsed: unknown = JSON.parse(body);
        if (
          typeof parsed !== "object" ||
          parsed === null ||
          Array.isArray(parsed)
        ) {
          setProblem("JSON body must be an object.");
          return;
        }
        jsonBody = parsed as Record<string, unknown>;
      } catch {
        setProblem("JSON body is not valid JSON.");
        return;
      }
    }
    if (bodyBlocked && body.trim() !== "") {
      setProblem(`${method} requests cannot include a JSON body.`);
      return;
    }
    setProblem("");
    run(
      (document) =>
        setHttpConfig(document, node.id, {
          connectionId: connectionId.trim(),
          connectionRevision: revision.trim(),
          fixtureDigest: digest.trim(),
          method,
          path,
          jsonBody,
        }),
      "HTTP step updated locally. Save project to update the executable workflow.",
    );
  }

  return (
    <form
      className="graph-editor http-authoring"
      aria-label="HTTP step settings"
      onSubmit={submit}
    >
      <h4>HTTP request (mock fixture)</h4>
      <p className="decision-limit">
        Runs <code>nexus.http.json</code> against a Dev mock fixture.
        Auth-header and OAuth connection kinds are registered under Connections
        (opaque labels only). This form does not accept secrets or enable live
        egress; live remains opt-in and is not production Entra. Outputs stay
        status-only (no Authorization or response body).
      </p>
      <fieldset disabled={disabled}>
        <ConnectionPicker
          connectionId={connectionId}
          connectionRevision={revision}
          options={options}
          onChange={pick}
          idPrefix={`http-${node.id}`}
          label="Connection and mock fixture"
        />
        <label htmlFor={`http-${node.id}-digest`}>Fixture digest</label>
        <input
          id={`http-${node.id}-digest`}
          value={digest}
          onChange={(event) => setDigest(event.target.value)}
          placeholder="sha256:…"
          autoComplete="off"
          spellCheck={false}
          maxLength={71}
        />
        <label htmlFor={`http-${node.id}-method`}>Method</label>
        <select
          id={`http-${node.id}-method`}
          value={method}
          onChange={(event) => setMethod(event.target.value as HttpMethod)}
        >
          {HTTP_METHODS.map((item) => (
            <option key={item} value={item}>
              {item}
            </option>
          ))}
        </select>
        <label htmlFor={`http-${node.id}-path`}>Path</label>
        <input
          id={`http-${node.id}-path`}
          value={path}
          onChange={(event) => setPath(event.target.value)}
          autoComplete="off"
          spellCheck={false}
          maxLength={4096}
        />
        <label htmlFor={`http-${node.id}-body`}>JSON body (object)</label>
        <textarea
          id={`http-${node.id}-body`}
          value={body}
          disabled={bodyBlocked}
          onChange={(event) => setBody(event.target.value)}
          spellCheck={false}
          rows={4}
        />
        {problem && (
          <p className="project-error" role="alert">
            {problem}
          </p>
        )}
        <button type="submit">Apply HTTP settings</button>
      </fieldset>
    </form>
  );
}

export function SqlStepEditor({
  node,
  options,
  disabled,
  run,
}: {
  node: ProjectNode;
  options: ConnectionPickOption[];
  disabled: boolean;
  run: GraphRun;
}) {
  const sql = node.sql!;
  const [connectionId, setConnectionId] = useState(sql.connectionId);
  const [revision, setRevision] = useState(sql.connectionRevision);
  const [digest, setDigest] = useState(sql.fixtureDigest);
  const [statement, setStatement] = useState(sql.statement);
  const [parametersText, setParametersText] = useState(
    sql.parameters === null ||
      (typeof sql.parameters === "object" &&
        !Array.isArray(sql.parameters) &&
        Object.keys(sql.parameters).length === 0)
      ? ""
      : JSON.stringify(sql.parameters, null, 2),
  );
  const [maxRows, setMaxRows] = useState(String(sql.maxRows));
  const [maxCellChars, setMaxCellChars] = useState(String(sql.maxCellChars));
  const [problem, setProblem] = useState("");

  function pick(id: string, nextRevision: string) {
    setConnectionId(id);
    setRevision(nextRevision);
    const match = options.find(
      (item) =>
        item.connection_id === id &&
        item.connection_revision === nextRevision &&
        item.fixture_digest,
    );
    if (match?.fixture_digest) setDigest(match.fixture_digest);
  }

  function submit(event: React.FormEvent) {
    event.preventDefault();
    let parameters: Record<string, unknown> | unknown[] | null = {};
    if (parametersText.trim() !== "") {
      try {
        const parsed: unknown = JSON.parse(parametersText);
        if (
          typeof parsed !== "object" ||
          parsed === null ||
          !(isObject(parsed) || Array.isArray(parsed))
        ) {
          setProblem("Parameters must be a JSON object or array.");
          return;
        }
        parameters = parsed as Record<string, unknown> | unknown[];
      } catch {
        setProblem("Parameters are not valid JSON.");
        return;
      }
    }
    const rows = Number(maxRows);
    const cells = Number(maxCellChars);
    if (!Number.isInteger(rows) || rows < 1 || rows > 1000) {
      setProblem("max_rows must be an integer from 1 to 1000.");
      return;
    }
    if (!Number.isInteger(cells) || cells < 1 || cells > 4096) {
      setProblem("max_cell_chars must be an integer from 1 to 4096.");
      return;
    }
    setProblem("");
    run(
      (document) =>
        setSqlConfig(document, node.id, {
          connectionId: connectionId.trim(),
          connectionRevision: revision.trim(),
          fixtureDigest: digest.trim(),
          statement,
          parameters,
          maxRows: rows,
          maxCellChars: cells,
        }),
      "SQL Query step updated locally (proof.v1 mock). Save project to update the executable workflow.",
    );
  }

  return (
    <form
      className="graph-editor sql-authoring"
      aria-label="SQL Query step settings"
      onSubmit={submit}
    >
      <h4>SQL Query (mock fixture · proof.v1)</h4>
      <p className="decision-limit">
        Runs <code>nexus.sql.query</code> against a Dev SQL mock fixture as a
        parameterized READ. This form does not accept credentials, passwords,
        DSNs, or connection strings — register opaque SQL connection metadata
        under Connections. ADR 0073 rejects non-HTTP activities in graph.v1;
        keep SQL on a linear proof.v1 workflow. Live database egress and SQL
        execute/writes are not implemented.
      </p>
      <fieldset disabled={disabled}>
        <ConnectionPicker
          connectionId={connectionId}
          connectionRevision={revision}
          options={options}
          onChange={pick}
          idPrefix={`sql-${node.id}`}
          label="SQL connection and mock fixture"
        />
        <label htmlFor={`sql-${node.id}-digest`}>Fixture digest</label>
        <input
          id={`sql-${node.id}-digest`}
          value={digest}
          onChange={(event) => setDigest(event.target.value)}
          placeholder="sha256:…"
          autoComplete="off"
          spellCheck={false}
          maxLength={71}
        />
        <label htmlFor={`sql-${node.id}-statement`}>Statement (READ)</label>
        <textarea
          id={`sql-${node.id}-statement`}
          value={statement}
          onChange={(event) => setStatement(event.target.value)}
          spellCheck={false}
          rows={4}
        />
        <label htmlFor={`sql-${node.id}-parameters`}>
          Parameters (JSON object or array)
        </label>
        <textarea
          id={`sql-${node.id}-parameters`}
          value={parametersText}
          onChange={(event) => setParametersText(event.target.value)}
          spellCheck={false}
          rows={3}
          placeholder='{"dept":"engineering"}'
        />
        <label htmlFor={`sql-${node.id}-max-rows`}>max_rows</label>
        <input
          id={`sql-${node.id}-max-rows`}
          type="number"
          min={1}
          max={1000}
          value={maxRows}
          onChange={(event) => setMaxRows(event.target.value)}
        />
        <label htmlFor={`sql-${node.id}-max-cell`}>max_cell_chars</label>
        <input
          id={`sql-${node.id}-max-cell`}
          type="number"
          min={1}
          max={4096}
          value={maxCellChars}
          onChange={(event) => setMaxCellChars(event.target.value)}
        />
        {problem && (
          <p className="project-error" role="alert">
            {problem}
          </p>
        )}
        <button type="submit">Apply SQL settings</button>
      </fieldset>
    </form>
  );
}

export function SqlExecuteStepEditor({
  node,
  options,
  disabled,
  run,
}: {
  node: ProjectNode;
  options: ConnectionPickOption[];
  disabled: boolean;
  run: GraphRun;
}) {
  const sqlExecute = node.sqlExecute!;
  const [connectionId, setConnectionId] = useState(sqlExecute.connectionId);
  const [revision, setRevision] = useState(sqlExecute.connectionRevision);
  const [digest, setDigest] = useState(sqlExecute.fixtureDigest);
  const [statement, setStatement] = useState(sqlExecute.statement);
  const [parametersText, setParametersText] = useState(
    sqlExecute.parameters === null ||
      (typeof sqlExecute.parameters === "object" &&
        !Array.isArray(sqlExecute.parameters) &&
        Object.keys(sqlExecute.parameters).length === 0)
      ? ""
      : JSON.stringify(sqlExecute.parameters, null, 2),
  );
  const [idempotencyKey, setIdempotencyKey] = useState(
    sqlExecute.idempotencyKey ?? "",
  );
  const [maxRowsAffected, setMaxRowsAffected] = useState(
    String(sqlExecute.maxRowsAffected),
  );
  const [problem, setProblem] = useState("");

  function pick(id: string, nextRevision: string) {
    setConnectionId(id);
    setRevision(nextRevision);
    const match = options.find(
      (item) =>
        item.connection_id === id &&
        item.connection_revision === nextRevision &&
        item.fixture_digest,
    );
    if (match?.fixture_digest) setDigest(match.fixture_digest);
  }

  function submit(event: React.FormEvent) {
    event.preventDefault();
    let parameters: Record<string, unknown> | unknown[] | null = {};
    if (parametersText.trim() !== "") {
      try {
        const parsed: unknown = JSON.parse(parametersText);
        if (
          typeof parsed !== "object" ||
          parsed === null ||
          !(isObject(parsed) || Array.isArray(parsed))
        ) {
          setProblem("Parameters must be a JSON object or array.");
          return;
        }
        parameters = parsed as Record<string, unknown> | unknown[];
      } catch {
        setProblem("Parameters are not valid JSON.");
        return;
      }
    }
    const rows = Number(maxRowsAffected);
    if (!Number.isInteger(rows) || rows < 0 || rows > 1_000_000) {
      setProblem("max_rows_affected must be an integer from 0 to 1000000.");
      return;
    }
    setProblem("");
    run(
      (document) =>
        setSqlExecuteConfig(document, node.id, {
          connectionId: connectionId.trim(),
          connectionRevision: revision.trim(),
          fixtureDigest: digest.trim(),
          statement,
          parameters,
          idempotencyKey:
            idempotencyKey.trim() === "" ? null : idempotencyKey.trim(),
          maxRowsAffected: rows,
        }),
      "SQL Execute step updated locally (proof.v1 mock). Save project to update the executable workflow.",
    );
  }

  return (
    <form
      className="graph-editor sql-authoring"
      aria-label="SQL Execute step settings"
      onSubmit={submit}
    >
      <h4>SQL Execute (mock fixture · proof.v1)</h4>
      <p className="decision-limit">
        Runs <code>nexus.sql.execute</code> against a Dev SQL execute mock
        fixture (ADR 0077) as a parameterized write or DDL-safe statement.
        Acceptance metadata only — no result sets. Optional{" "}
        <code>idempotency_key</code> documents a business dedupe token; retries
        still reuse the trusted host <code>operation_id</code>. Prefer{" "}
        <code>IF NOT EXISTS</code> / natural keys for safe retries. This form
        does not accept credentials, passwords, DSNs, or connection strings —
        register opaque SQL connection metadata under Connections. ADR 0073
        rejects non-HTTP activities in graph.v1; keep SQL Execute on a linear
        proof.v1 workflow. Live database egress is not implemented.
      </p>
      <fieldset disabled={disabled}>
        <ConnectionPicker
          connectionId={connectionId}
          connectionRevision={revision}
          options={options}
          onChange={pick}
          idPrefix={`sql-execute-${node.id}`}
          label="SQL connection and execute mock fixture"
        />
        <label htmlFor={`sql-execute-${node.id}-digest`}>Fixture digest</label>
        <input
          id={`sql-execute-${node.id}-digest`}
          value={digest}
          onChange={(event) => setDigest(event.target.value)}
          placeholder="sha256:…"
          autoComplete="off"
          spellCheck={false}
          maxLength={71}
        />
        <label htmlFor={`sql-execute-${node.id}-statement`}>
          Statement (write / DDL-safe)
        </label>
        <textarea
          id={`sql-execute-${node.id}-statement`}
          value={statement}
          onChange={(event) => setStatement(event.target.value)}
          spellCheck={false}
          rows={4}
        />
        <label htmlFor={`sql-execute-${node.id}-parameters`}>
          Parameters (JSON object or array)
        </label>
        <textarea
          id={`sql-execute-${node.id}-parameters`}
          value={parametersText}
          onChange={(event) => setParametersText(event.target.value)}
          spellCheck={false}
          rows={3}
          placeholder='{"id":"42"}'
        />
        <label htmlFor={`sql-execute-${node.id}-idempotency`}>
          idempotency_key (optional)
        </label>
        <input
          id={`sql-execute-${node.id}-idempotency`}
          value={idempotencyKey}
          onChange={(event) => setIdempotencyKey(event.target.value)}
          autoComplete="off"
          spellCheck={false}
          placeholder="business-dedupe-token"
        />
        <label htmlFor={`sql-execute-${node.id}-max-rows`}>
          max_rows_affected
        </label>
        <input
          id={`sql-execute-${node.id}-max-rows`}
          type="number"
          min={0}
          max={1000000}
          value={maxRowsAffected}
          onChange={(event) => setMaxRowsAffected(event.target.value)}
        />
        {problem && (
          <p className="project-error" role="alert">
            {problem}
          </p>
        )}
        <button type="submit">Apply SQL Execute settings</button>
      </fieldset>
    </form>
  );
}

export function JsonMapStepEditor({
  node,
  disabled,
  run,
}: {
  node: ProjectNode;
  disabled: boolean;
  run: GraphRun;
}) {
  const jsonMap = node.jsonMap!;
  const [digest, setDigest] = useState(jsonMap.fixtureDigest);
  const [sourceText, setSourceText] = useState(
    JSON.stringify(jsonMap.source, null, 2),
  );
  const [mappingsText, setMappingsText] = useState(
    JSON.stringify(
      jsonMap.mappings.map((item) => ({
        source_path: item.sourcePath,
        target_path: item.targetPath,
      })),
      null,
      2,
    ),
  );
  const [problem, setProblem] = useState("");

  function submit(event: React.FormEvent) {
    event.preventDefault();
    let source: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(sourceText);
      if (!isObject(parsed)) {
        setProblem("Source must be a JSON object.");
        return;
      }
      source = parsed;
    } catch {
      setProblem("Source is not valid JSON.");
      return;
    }
    let mappings: JsonFieldMapping[];
    try {
      const parsed: unknown = JSON.parse(mappingsText);
      if (!Array.isArray(parsed) || parsed.length < 1) {
        setProblem("Mappings must be a non-empty JSON array.");
        return;
      }
      mappings = [];
      for (const item of parsed) {
        if (
          !isObject(item) ||
          typeof item.source_path !== "string" ||
          typeof item.target_path !== "string"
        ) {
          setProblem(
            "Each mapping needs string source_path and target_path fields.",
          );
          return;
        }
        mappings.push({
          sourcePath: item.source_path,
          targetPath: item.target_path,
        });
      }
    } catch {
      setProblem("Mappings are not valid JSON.");
      return;
    }
    setProblem("");
    run(
      (document) =>
        setJsonMapConfig(document, node.id, {
          fixtureDigest: digest.trim(),
          source,
          mappings,
        }),
      "JSON map step updated locally (proof.v1 mock). Save project to update the executable workflow.",
    );
  }

  return (
    <form
      className="graph-editor json-map-authoring"
      aria-label="JSON map step settings"
      onSubmit={submit}
    >
      <h4>JSON map (pure transform · proof.v1)</h4>
      <p className="decision-limit">
        Runs <code>nexus.json.map</code> as a deterministic local reshape: no
        connection, credentials, or network. Mock mode pins{" "}
        <code>fixture_digest</code> to the canonical expected{" "}
        <code>result</code> digest. ADR 0073 keeps graph.v1 HTTP-mock-only; keep
        JSON map on a linear proof.v1 workflow.
      </p>
      <fieldset disabled={disabled}>
        <label htmlFor={`json-map-${node.id}-digest`}>
          Expected result digest
        </label>
        <input
          id={`json-map-${node.id}-digest`}
          value={digest}
          onChange={(event) => setDigest(event.target.value)}
          placeholder="sha256:…"
          autoComplete="off"
          spellCheck={false}
          maxLength={71}
        />
        <label htmlFor={`json-map-${node.id}-source`}>Source JSON object</label>
        <textarea
          id={`json-map-${node.id}-source`}
          value={sourceText}
          onChange={(event) => setSourceText(event.target.value)}
          spellCheck={false}
          rows={6}
        />
        <label htmlFor={`json-map-${node.id}-mappings`}>
          Mappings (JSON array of source_path / target_path)
        </label>
        <textarea
          id={`json-map-${node.id}-mappings`}
          value={mappingsText}
          onChange={(event) => setMappingsText(event.target.value)}
          spellCheck={false}
          rows={5}
          placeholder='[{"source_path":"/user/email","target_path":"/email"}]'
        />
        {problem && (
          <p className="project-error" role="alert">
            {problem}
          </p>
        )}
        <button type="submit">Apply JSON map settings</button>
      </fieldset>
    </form>
  );
}

function operandNodes(document: ProjectDocument, kind: "http" | "approval") {
  return document.nodes.filter((node) => node.kind === kind);
}

export function DecisionRulesEditor({
  document,
  node,
  disabled,
  run,
}: {
  document: ProjectDocument;
  node: ProjectNode;
  disabled: boolean;
  run: GraphRun;
}) {
  const config = node.decisionConfig!;
  const [nonce, setNonce] = useState(0);
  const httpNodes = operandNodes(document, "http");
  const approvals = operandNodes(document, "approval");
  const scope = parallelScope(document);
  const targets = document.nodes.filter(
    (item) =>
      item.id !== node.id &&
      item.kind !== "start" &&
      item.kind !== "join" &&
      !scope.has(item.id),
  );
  const edgeFor = (port: string) =>
    document.edges.find(
      (edge) => edge.source === node.id && edge.label === port,
    );

  function patch(index: number, change: RulePatch, notice = "Rule updated.") {
    setNonce((value) => value + 1);
    run(
      (current) => updateDecisionRule(current, node.id, index, change),
      notice,
    );
  }

  function changeOperand(index: number, kind: ConditionOperand["kind"]) {
    const rule = config.rules[index];
    if (!rule || rule.left.kind === kind) return;
    if (kind === "input")
      return patch(index, { left: { kind, pointer: "/value" } });
    if (kind === "status_code")
      return patch(index, {
        left: { kind, nodeId: httpNodes[0]?.id ?? "" },
        right: 200,
        op: rule.op === "in" ? "eq" : rule.op,
      });
    patch(index, {
      left: { kind, nodeId: approvals[0]?.id ?? "" },
      right: "approved",
      op: "eq",
    });
  }

  return (
    <section
      className="graph-editor decision-rules"
      aria-label="Decision rules"
      key={nonce}
    >
      <h4>Decision rules</h4>
      <p className="decision-limit">
        Rules run in order; the first match wins. A default branch is required
        and is taken when no rule matches.
      </p>
      <fieldset disabled={disabled}>
        {config.rules.map((rule, index) => {
          const idBase = `${node.id}-rule-${index}`;
          const edge = edgeFor(rule.port);
          return (
            <fieldset
              className="decision-rule"
              key={`${index}:${rule.port}`}
              aria-label={`Rule ${index + 1}`}
            >
              <legend>Rule {index + 1}</legend>
              <label htmlFor={`${idBase}-port`}>Branch name</label>
              <input
                id={`${idBase}-port`}
                defaultValue={rule.port}
                maxLength={128}
                onBlur={(event) => {
                  const next = event.target.value.trim();
                  if (next !== rule.port) patch(index, { port: next });
                }}
              />
              <label htmlFor={`${idBase}-operand`}>When</label>
              <select
                id={`${idBase}-operand`}
                value={rule.left.kind}
                onChange={(event) =>
                  changeOperand(
                    index,
                    event.target.value as ConditionOperand["kind"],
                  )
                }
              >
                <option value="input">Input value</option>
                <option value="status_code" disabled={!httpNodes.length}>
                  HTTP status code
                </option>
                <option value="approval_outcome" disabled={!approvals.length}>
                  Approval outcome
                </option>
              </select>
              {rule.left.kind === "input" ? (
                <>
                  <label htmlFor={`${idBase}-pointer`}>
                    Input JSON Pointer
                  </label>
                  <input
                    id={`${idBase}-pointer`}
                    defaultValue={rule.left.pointer}
                    spellCheck={false}
                    onBlur={(event) => {
                      const next = event.target.value.trim();
                      if (
                        rule.left.kind === "input" &&
                        next !== rule.left.pointer
                      )
                        patch(index, {
                          left: { kind: "input", pointer: next },
                        });
                    }}
                  />
                </>
              ) : (
                <>
                  <label htmlFor={`${idBase}-step`}>
                    {rule.left.kind === "status_code"
                      ? "HTTP step"
                      : "Approval step"}
                  </label>
                  <select
                    id={`${idBase}-step`}
                    value={rule.left.nodeId}
                    onChange={(event) =>
                      patch(index, {
                        left: {
                          kind: rule.left.kind as "status_code",
                          nodeId: event.target.value,
                        },
                      })
                    }
                  >
                    {rule.left.nodeId === "" && (
                      <option value="">Choose…</option>
                    )}
                    {(rule.left.kind === "status_code"
                      ? httpNodes
                      : approvals
                    ).map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.label} ({item.id})
                      </option>
                    ))}
                  </select>
                </>
              )}
              <label htmlFor={`${idBase}-op`}>Operator</label>
              <select
                id={`${idBase}-op`}
                value={rule.op}
                onChange={(event) =>
                  patch(index, { op: event.target.value as ConditionOperator })
                }
              >
                {CONDITION_OPERATORS.map((op) => (
                  <option key={op} value={op}>
                    {OPERATOR_LABELS[op]}
                  </option>
                ))}
              </select>
              {rule.left.kind === "approval_outcome" && rule.op !== "in" ? (
                <>
                  <label htmlFor={`${idBase}-right`}>Outcome</label>
                  <select
                    id={`${idBase}-right`}
                    value={String(rule.right)}
                    onChange={(event) =>
                      patch(index, { right: event.target.value })
                    }
                  >
                    <option value="approved">approved</option>
                    <option value="rejected">rejected</option>
                  </select>
                </>
              ) : (
                <>
                  <label htmlFor={`${idBase}-right`}>
                    {rule.op === "in" ? "Values (comma separated)" : "Value"}
                  </label>
                  <input
                    id={`${idBase}-right`}
                    defaultValue={formatRight(rule.right)}
                    maxLength={1024}
                    onBlur={(event) => {
                      const next = parseRightText(rule.op, event.target.value);
                      if (formatRight(next) !== formatRight(rule.right))
                        patch(index, { right: next });
                    }}
                  />
                </>
              )}
              <label htmlFor={`${idBase}-target`}>Go to</label>
              <select
                id={`${idBase}-target`}
                value={edge?.target ?? ""}
                onChange={(event) => {
                  setNonce((value) => value + 1);
                  run(
                    (current) =>
                      retargetDecisionBranch(
                        current,
                        node.id,
                        rule.port,
                        event.target.value,
                      ),
                    "Branch target updated.",
                  );
                }}
              >
                {targets.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.label} ({item.id})
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={config.rules.length <= 1}
                onClick={() =>
                  run(
                    (current) => removeDecisionRule(current, node.id, index),
                    `Rule ${rule.port} removed.`,
                  )
                }
              >
                Remove rule {index + 1}
              </button>
            </fieldset>
          );
        })}
        <button
          type="button"
          disabled={config.rules.length >= MAX_RULES}
          onClick={() =>
            run((current) => addDecisionRule(current, node.id), "Rule added.")
          }
        >
          Add rule
        </button>
        <fieldset className="decision-rule decision-default">
          <legend>Default branch (required)</legend>
          <label htmlFor={`${node.id}-default-port`}>Default branch name</label>
          <input
            id={`${node.id}-default-port`}
            defaultValue={config.defaultPort}
            maxLength={128}
            required
            onBlur={(event) => {
              const next = event.target.value.trim();
              if (next !== config.defaultPort) {
                setNonce((value) => value + 1);
                run(
                  (current) => setDecisionDefaultPort(current, node.id, next),
                  "Default branch renamed.",
                );
              }
            }}
          />
          <label htmlFor={`${node.id}-default-target`}>Go to</label>
          <select
            id={`${node.id}-default-target`}
            value={edgeFor(config.defaultPort)?.target ?? ""}
            onChange={(event) => {
              setNonce((value) => value + 1);
              run(
                (current) =>
                  retargetDecisionBranch(
                    current,
                    node.id,
                    config.defaultPort,
                    event.target.value,
                  ),
                "Default branch target updated.",
              );
            }}
          >
            {targets.map((item) => (
              <option key={item.id} value={item.id}>
                {item.label} ({item.id})
              </option>
            ))}
          </select>
        </fieldset>
      </fieldset>
    </section>
  );
}

export function ParallelEditor({
  document,
  node,
  disabled,
  run,
}: {
  document: ProjectDocument;
  node: ProjectNode;
  disabled: boolean;
  run: GraphRun;
}) {
  const region = parallelRegions(document).find(
    (item) => item.forkId === node.id,
  );
  if (!region) return null;
  return (
    <section
      className="graph-editor parallel-authoring"
      aria-label="Parallel branches"
    >
      <h4>Parallel branches</h4>
      <p className="decision-limit">
        Every branch runs, and the join waits for all of them. Branches hold
        linear approval or HTTP steps; fork/join blocks cannot be nested.
        {region.joinId ? "" : " This fork has no matching join yet."}
      </p>
      <ul className="decision-branches">
        {region.branches.map((branch) => (
          <li key={branch.port}>
            <span>
              {branch.port}:{" "}
              {branch.nodeIds
                .map(
                  (id) => document.nodes.find((item) => item.id === id)?.label,
                )
                .join(" → ") || "empty"}
            </span>
            <button
              type="button"
              disabled={disabled || region.branches.length <= MIN_BRANCHES}
              onClick={() =>
                run(
                  (current) =>
                    removeParallelBranch(current, node.id, branch.port),
                  `Branch ${branch.port} removed.`,
                )
              }
            >
              Remove {branch.port}
            </button>
          </li>
        ))}
      </ul>
      <button
        type="button"
        disabled={
          disabled || !region.joinId || region.branches.length >= MAX_BRANCHES
        }
        onClick={() =>
          run((current) => addParallelBranch(current, node.id), "Branch added.")
        }
      >
        Add branch
      </button>
    </section>
  );
}

export function WaitDurationEditor({
  node,
  disabled,
  graphRuntime,
  run,
}: {
  node: ProjectNode;
  disabled: boolean;
  graphRuntime: boolean;
  run: GraphRun;
}) {
  const seconds = node.wait?.seconds ?? 60;
  const [draft, setDraft] = useState(String(seconds));
  const [problem, setProblem] = useState("");
  return (
    <section className="graph-editor wait-authoring" aria-label="Wait duration">
      <h4>Wait duration</h4>
      <p className="decision-limit">
        Uses Temporal timer semantics on the proof.v1 runtime (<code>wait</code>{" "}
        with <code>seconds</code>). ADR 0073 rejects wait in graph.v1 — keep
        this step on a linear proof workflow, or remove Decision/parallel/join
        before activating. For a wall-clock datetime, use{" "}
        <strong>Delay until</strong> instead.
      </p>
      {graphRuntime && (
        <p className="project-notice" role="status">
          This workflow already uses graph.v1 control nodes. Wait will be
          rejected at graph validation until those nodes are removed.
        </p>
      )}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          const parsed = Number(draft);
          if (
            draft.trim() === "" ||
            !Number.isFinite(parsed) ||
            parsed < 0 ||
            parsed > 86400
          ) {
            setProblem(
              "Enter a finite duration in seconds between 0 and 86400.",
            );
            return;
          }
          setProblem("");
          run(
            (current) => setWaitSeconds(current, node.id, parsed),
            `Wait duration set to ${parsed} second${parsed === 1 ? "" : "s"}.`,
          );
        }}
      >
        <label htmlFor={`${node.id}-wait-seconds`}>Seconds</label>
        <input
          id={`${node.id}-wait-seconds`}
          type="number"
          min={0}
          max={86400}
          step="any"
          disabled={disabled}
          value={draft}
          onChange={(event) => {
            setDraft(event.target.value);
            setProblem("");
          }}
        />
        {problem && (
          <p className="project-notice" role="alert">
            {problem}
          </p>
        )}
        <button type="submit" disabled={disabled}>
          Apply duration
        </button>
      </form>
    </section>
  );
}

export function DelayUntilEditor({
  node,
  disabled,
  graphRuntime,
  run,
}: {
  node: ProjectNode;
  disabled: boolean;
  graphRuntime: boolean;
  run: GraphRun;
}) {
  const config = node.delayUntil ?? defaultDelayUntilConfig();
  const [until, setUntil] = useState(config.until);
  const [timezone, setTimezone] = useState(config.timezone);
  const [problem, setProblem] = useState("");
  return (
    <section
      className="graph-editor delay-until-authoring"
      aria-label="Delay until calendar"
    >
      <h4>Delay until (calendar)</h4>
      <p className="decision-limit">
        Uses Temporal timer semantics on proof.v1 (<code>wait</code> with{" "}
        <code>until</code> + <code>timezone</code>). Wall clock is naive{" "}
        <code>YYYY-MM-DDTHH:MM:SS</code> in an IANA zone; the runtime sleeps the
        remaining duration from Temporal <code>workflow.now()</code>. ADR 0073
        rejects wait in graph.v1. Duration-only delays stay on{" "}
        <strong>Wait</strong>.
      </p>
      {graphRuntime && (
        <p className="project-notice" role="status">
          This workflow already uses graph.v1 control nodes. Delay until will be
          rejected at graph validation until those nodes are removed.
        </p>
      )}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          const next = { until: until.trim(), timezone: timezone.trim() };
          const issue = delayUntilConfigProblem(next);
          if (issue) {
            setProblem(issue);
            return;
          }
          setProblem("");
          run(
            (current) => setDelayUntilConfig(current, node.id, next),
            `Delay until set to ${next.until} (${next.timezone}).`,
          );
        }}
      >
        <label htmlFor={`${node.id}-delay-until`}>
          Until (local wall clock)
        </label>
        <input
          id={`${node.id}-delay-until`}
          value={until}
          disabled={disabled}
          placeholder="2099-01-01T09:00:00"
          autoComplete="off"
          spellCheck={false}
          maxLength={19}
          onChange={(event) => {
            setUntil(event.target.value);
            setProblem("");
          }}
        />
        <label htmlFor={`${node.id}-delay-timezone`}>Timezone (IANA)</label>
        <input
          id={`${node.id}-delay-timezone`}
          value={timezone}
          disabled={disabled}
          placeholder="UTC"
          autoComplete="off"
          spellCheck={false}
          maxLength={64}
          onChange={(event) => {
            setTimezone(event.target.value);
            setProblem("");
          }}
        />
        {problem && (
          <p className="project-notice" role="alert">
            {problem}
          </p>
        )}
        <button type="submit" disabled={disabled}>
          Apply delay until
        </button>
      </form>
    </section>
  );
}

export function ApprovalOnRejectEditor({
  node,
  disabled,
  run,
}: {
  node: ProjectNode;
  disabled: boolean;
  run: GraphRun;
}) {
  return (
    <section
      className="graph-editor approval-authoring"
      aria-label="Approval rejection"
    >
      <label htmlFor={`${node.id}-on-reject`}>When rejected</label>
      <select
        id={`${node.id}-on-reject`}
        disabled={disabled}
        value={node.onReject ?? ""}
        onChange={(event) => {
          const value = event.target.value;
          if (value === "fail" || value === "continue")
            run(
              (current) => setApprovalOnReject(current, node.id, value),
              "Rejection handling updated.",
            );
        }}
      >
        {node.onReject === undefined && (
          <option value="">Not set (proof.v1 default)</option>
        )}
        <option value="fail">Fail the run</option>
        <option value="continue">Continue (outcome becomes rejected)</option>
      </select>
    </section>
  );
}

export function ApprovalAssigneesEditor({
  node,
  disabled,
  run,
}: {
  node: ProjectNode;
  disabled: boolean;
  run: GraphRun;
}) {
  const [value, setValue] = useState(
    (node.assigneeUserIds ?? ["pending-assignment"]).join(", "),
  );

  function submit(event: React.FormEvent) {
    event.preventDefault();
    const userIds = value
      .split(/[\s,]+/)
      .map((id) => id.trim())
      .filter(Boolean);
    run(
      (current) => setApprovalAssignees(current, node.id, userIds),
      "Approval assignees updated locally.",
    );
  }

  return (
    <form
      className="graph-editor approval-authoring"
      aria-label="Approval assignees"
      onSubmit={submit}
    >
      <h4>Assignees</h4>
      <p className="decision-limit">
        Managed-task user ids (comma or space separated). Replace{" "}
        <code>pending-assignment</code> with the signed-in demo user before
        publishing a parallel branch approval.
      </p>
      <label htmlFor={`${node.id}-assignees`}>Assignee user IDs</label>
      <input
        id={`${node.id}-assignees`}
        disabled={disabled}
        value={value}
        onChange={(event) => setValue(event.target.value)}
        spellCheck={false}
        autoComplete="off"
      />
      <button type="submit" disabled={disabled}>
        Apply assignees
      </button>
    </form>
  );
}
