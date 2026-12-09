/** Configure Blob get / Blob put (ADR 0075 mock-first Dev builtins). */
import { useState } from "react";
import {
  blobGetConfigProblem,
  blobPutConfigProblem,
  setBlobGetConfig,
  setBlobPutConfig,
} from "./blob-edit";
import { DEFAULT_BLOB_MAX_BYTES, HARD_BLOB_MAX_BYTES } from "./blob-contract";
import type {
  BlobGetNodeConfig,
  BlobPutNodeConfig,
  ProjectNode,
} from "./model";
import type { GraphRun } from "./ProjectsGraphEditors";

export function BlobGetStepEditor({
  node,
  disabled,
  run,
}: {
  node: ProjectNode;
  disabled: boolean;
  run: GraphRun;
}) {
  const initial = node.blobGet!;
  const [connectionId, setConnectionId] = useState(initial.connectionId);
  const [revision, setRevision] = useState(initial.connectionRevision);
  const [digest, setDigest] = useState(initial.fixtureDigest);
  const [objectKey, setObjectKey] = useState(initial.objectKey);
  const [maxBytes, setMaxBytes] = useState(String(initial.maxBytes));
  const [contentType, setContentType] = useState(initial.contentType ?? "");
  const [problem, setProblem] = useState("");

  function submit(event: React.FormEvent) {
    event.preventDefault();
    const parsedMax = Number(maxBytes);
    const config: BlobGetNodeConfig = {
      connectionId: connectionId.trim(),
      connectionRevision: revision.trim(),
      fixtureDigest: digest.trim(),
      objectKey: objectKey.trim(),
      maxBytes: Number.isFinite(parsedMax) ? parsedMax : DEFAULT_BLOB_MAX_BYTES,
      contentType: contentType.trim() === "" ? null : contentType.trim(),
    };
    const issue = blobGetConfigProblem(config);
    if (issue) {
      setProblem(issue);
      return;
    }
    setProblem("");
    run(
      (document) => setBlobGetConfig(document, node.id, config),
      "Blob get step updated locally. Save project to update the executable workflow.",
    );
  }

  return (
    <form
      className="graph-editor http-authoring"
      aria-label="Blob get step settings"
      onSubmit={submit}
    >
      <h4>Blob get (mock fixture)</h4>
      <p className="decision-limit">
        Runs <code>nexus.blob.get</code> against a Dev mock fixture. Pin a blob
        connection revision, object key, size limit and fixture digest. Outputs
        stay summary-only (digest/size/status — never raw bytes). proof.v1 only;
        not production Azure/S3 and not on graph.v1.
      </p>
      <fieldset disabled={disabled}>
        <label htmlFor={`blob-get-${node.id}-connection`}>Connection id</label>
        <input
          id={`blob-get-${node.id}-connection`}
          value={connectionId}
          onChange={(event) => setConnectionId(event.target.value)}
          autoComplete="off"
          spellCheck={false}
        />
        <label htmlFor={`blob-get-${node.id}-revision`}>
          Connection revision
        </label>
        <input
          id={`blob-get-${node.id}-revision`}
          value={revision}
          onChange={(event) => setRevision(event.target.value)}
          autoComplete="off"
          spellCheck={false}
        />
        <label htmlFor={`blob-get-${node.id}-digest`}>Fixture digest</label>
        <input
          id={`blob-get-${node.id}-digest`}
          value={digest}
          onChange={(event) => setDigest(event.target.value)}
          placeholder="sha256:…"
          autoComplete="off"
          spellCheck={false}
          maxLength={71}
        />
        <label htmlFor={`blob-get-${node.id}-key`}>Object key / path</label>
        <input
          id={`blob-get-${node.id}-key`}
          value={objectKey}
          onChange={(event) => setObjectKey(event.target.value)}
          autoComplete="off"
          spellCheck={false}
          maxLength={1024}
        />
        <label htmlFor={`blob-get-${node.id}-max`}>Max bytes</label>
        <input
          id={`blob-get-${node.id}-max`}
          type="number"
          min={1}
          max={HARD_BLOB_MAX_BYTES}
          value={maxBytes}
          onChange={(event) => setMaxBytes(event.target.value)}
        />
        <label htmlFor={`blob-get-${node.id}-type`}>
          Content type (optional)
        </label>
        <input
          id={`blob-get-${node.id}-type`}
          value={contentType}
          onChange={(event) => setContentType(event.target.value)}
          autoComplete="off"
          spellCheck={false}
          maxLength={128}
        />
        {problem && (
          <p className="project-error" role="alert">
            {problem}
          </p>
        )}
        <button type="submit">Apply Blob get settings</button>
      </fieldset>
    </form>
  );
}

export function BlobPutStepEditor({
  node,
  disabled,
  run,
}: {
  node: ProjectNode;
  disabled: boolean;
  run: GraphRun;
}) {
  const initial = node.blobPut!;
  const [connectionId, setConnectionId] = useState(initial.connectionId);
  const [revision, setRevision] = useState(initial.connectionRevision);
  const [digest, setDigest] = useState(initial.fixtureDigest);
  const [objectKey, setObjectKey] = useState(initial.objectKey);
  const [maxBytes, setMaxBytes] = useState(String(initial.maxBytes));
  const [contentDigest, setContentDigest] = useState(initial.contentDigest);
  const [contentBytes, setContentBytes] = useState(
    String(initial.contentBytes),
  );
  const [contentType, setContentType] = useState(initial.contentType ?? "");
  const [problem, setProblem] = useState("");

  function submit(event: React.FormEvent) {
    event.preventDefault();
    const parsedMax = Number(maxBytes);
    const parsedBytes = Number(contentBytes);
    const config: BlobPutNodeConfig = {
      connectionId: connectionId.trim(),
      connectionRevision: revision.trim(),
      fixtureDigest: digest.trim(),
      objectKey: objectKey.trim(),
      maxBytes: Number.isFinite(parsedMax) ? parsedMax : DEFAULT_BLOB_MAX_BYTES,
      contentDigest: contentDigest.trim(),
      contentBytes: Number.isFinite(parsedBytes) ? parsedBytes : 0,
      contentType: contentType.trim() === "" ? null : contentType.trim(),
    };
    const issue = blobPutConfigProblem(config);
    if (issue) {
      setProblem(issue);
      return;
    }
    setProblem("");
    run(
      (document) => setBlobPutConfig(document, node.id, config),
      "Blob put step updated locally. Save project to update the executable workflow.",
    );
  }

  return (
    <form
      className="graph-editor http-authoring"
      aria-label="Blob put step settings"
      onSubmit={submit}
    >
      <h4>Blob put (mock fixture)</h4>
      <p className="decision-limit">
        Runs <code>nexus.blob.put</code> against a Dev mock fixture. Pin
        connection, object key, size limit, content digest/bytes and fixture
        digest — never paste raw file bytes into this form. Outputs stay
        summary-only. proof.v1 only; not production Azure/S3 and not on
        graph.v1.
      </p>
      <fieldset disabled={disabled}>
        <label htmlFor={`blob-put-${node.id}-connection`}>Connection id</label>
        <input
          id={`blob-put-${node.id}-connection`}
          value={connectionId}
          onChange={(event) => setConnectionId(event.target.value)}
          autoComplete="off"
          spellCheck={false}
        />
        <label htmlFor={`blob-put-${node.id}-revision`}>
          Connection revision
        </label>
        <input
          id={`blob-put-${node.id}-revision`}
          value={revision}
          onChange={(event) => setRevision(event.target.value)}
          autoComplete="off"
          spellCheck={false}
        />
        <label htmlFor={`blob-put-${node.id}-digest`}>Fixture digest</label>
        <input
          id={`blob-put-${node.id}-digest`}
          value={digest}
          onChange={(event) => setDigest(event.target.value)}
          placeholder="sha256:…"
          autoComplete="off"
          spellCheck={false}
          maxLength={71}
        />
        <label htmlFor={`blob-put-${node.id}-key`}>Object key / path</label>
        <input
          id={`blob-put-${node.id}-key`}
          value={objectKey}
          onChange={(event) => setObjectKey(event.target.value)}
          autoComplete="off"
          spellCheck={false}
          maxLength={1024}
        />
        <label htmlFor={`blob-put-${node.id}-content-digest`}>
          Content digest
        </label>
        <input
          id={`blob-put-${node.id}-content-digest`}
          value={contentDigest}
          onChange={(event) => setContentDigest(event.target.value)}
          placeholder="sha256:…"
          autoComplete="off"
          spellCheck={false}
          maxLength={71}
        />
        <label htmlFor={`blob-put-${node.id}-content-bytes`}>
          Content bytes
        </label>
        <input
          id={`blob-put-${node.id}-content-bytes`}
          type="number"
          min={0}
          max={HARD_BLOB_MAX_BYTES}
          value={contentBytes}
          onChange={(event) => setContentBytes(event.target.value)}
        />
        <label htmlFor={`blob-put-${node.id}-max`}>Max bytes</label>
        <input
          id={`blob-put-${node.id}-max`}
          type="number"
          min={1}
          max={HARD_BLOB_MAX_BYTES}
          value={maxBytes}
          onChange={(event) => setMaxBytes(event.target.value)}
        />
        <label htmlFor={`blob-put-${node.id}-type`}>
          Content type (optional)
        </label>
        <input
          id={`blob-put-${node.id}-type`}
          value={contentType}
          onChange={(event) => setContentType(event.target.value)}
          autoComplete="off"
          spellCheck={false}
          maxLength={128}
        />
        {problem && (
          <p className="project-error" role="alert">
            {problem}
          </p>
        )}
        <button type="submit">Apply Blob put settings</button>
      </fieldset>
    </form>
  );
}
