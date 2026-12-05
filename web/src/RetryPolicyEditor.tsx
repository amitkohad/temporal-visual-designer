/** Retry policy editor for a selected HTTP activity (TVD-17 attach pattern). */
import { useState } from "react";
import type { ProjectNode } from "./model";
import type { GraphRun } from "./ProjectsGraphEditors";
import {
  DESCRIPTOR_RETRY_POLICY,
  nodeRetryPolicy,
  setActivityRetryPolicy,
  type ActivityRetryPolicy,
} from "./retry-policy";

export function RetryPolicyEditor({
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
  const current = nodeRetryPolicy(node);
  const [timeoutSeconds, setTimeoutSeconds] = useState(
    String(current.timeoutSeconds),
  );
  const [maximumAttempts, setMaximumAttempts] = useState(
    String(current.maximumAttempts),
  );
  const [initialIntervalSeconds, setInitialIntervalSeconds] = useState(
    String(current.initialIntervalSeconds),
  );
  const [backoffCoefficient, setBackoffCoefficient] = useState(
    String(current.backoffCoefficient),
  );
  const [maximumIntervalSeconds, setMaximumIntervalSeconds] = useState(
    current.maximumIntervalSeconds === null
      ? ""
      : String(current.maximumIntervalSeconds),
  );
  const [nonRetryableText, setNonRetryableText] = useState(
    current.nonRetryableErrorTypes.join("\n"),
  );
  const [problem, setProblem] = useState("");
  const locked = graphRuntime;

  function submit(event: React.FormEvent) {
    event.preventDefault();
    if (locked) {
      setProblem(
        "graph.v1 pins HTTP activity policy to the descriptor defaults (ADR 0073).",
      );
      return;
    }
    const maximumInterval =
      maximumIntervalSeconds.trim() === ""
        ? null
        : Number(maximumIntervalSeconds);
    const policy: ActivityRetryPolicy = {
      timeoutSeconds: Number(timeoutSeconds),
      maximumAttempts: Number(maximumAttempts),
      initialIntervalSeconds: Number(initialIntervalSeconds),
      backoffCoefficient: Number(backoffCoefficient),
      maximumIntervalSeconds: maximumInterval,
      nonRetryableErrorTypes: nonRetryableText
        .split(/[\n,]+/)
        .map((item) => item.trim())
        .filter(Boolean),
    };
    setProblem("");
    run(
      (document) =>
        setActivityRetryPolicy(document, node.id, policy, { graphRuntime }),
      `Retry policy updated (${policy.maximumAttempts} attempt${
        policy.maximumAttempts === 1 ? "" : "s"
      }, backoff ${policy.backoffCoefficient}).`,
    );
  }

  function resetPinned() {
    setTimeoutSeconds(String(DESCRIPTOR_RETRY_POLICY.timeoutSeconds));
    setMaximumAttempts(String(DESCRIPTOR_RETRY_POLICY.maximumAttempts));
    setInitialIntervalSeconds(
      String(DESCRIPTOR_RETRY_POLICY.initialIntervalSeconds),
    );
    setBackoffCoefficient(String(DESCRIPTOR_RETRY_POLICY.backoffCoefficient));
    setMaximumIntervalSeconds("");
    setNonRetryableText("");
    setProblem("");
    run(
      (document) =>
        setActivityRetryPolicy(document, node.id, DESCRIPTOR_RETRY_POLICY, {
          graphRuntime,
        }),
      "Retry policy reset to descriptor defaults (30s / 1 attempt).",
    );
  }

  return (
    <section className="graph-editor retry-authoring" aria-label="Retry policy">
      <h4>Retry policy</h4>
      <p className="decision-limit">
        Attaches Temporal activity retry options to this HTTP step via{" "}
        <code>Node.policy</code> (not a wrapper node). Applied on proof.v1
        dispatch; graph.v1 keeps the HTTP descriptor pin (30s / 1 attempt).
      </p>
      {locked && (
        <p className="project-notice" role="status">
          This workflow uses graph.v1 control nodes. HTTP retry stays pinned to
          the descriptor policy (ADR 0073). Remove Decision, parallel, and join
          to author custom attempts or backoff on proof.v1.
        </p>
      )}
      <form onSubmit={submit}>
        <fieldset disabled={disabled || locked}>
          <label htmlFor={`${node.id}-retry-timeout`}>
            Start-to-close timeout (seconds)
          </label>
          <input
            id={`${node.id}-retry-timeout`}
            type="number"
            min={1}
            max={86400}
            step={1}
            value={timeoutSeconds}
            onChange={(event) => setTimeoutSeconds(event.target.value)}
          />
          <label htmlFor={`${node.id}-retry-attempts`}>Maximum attempts</label>
          <input
            id={`${node.id}-retry-attempts`}
            type="number"
            min={1}
            max={100}
            step={1}
            value={maximumAttempts}
            onChange={(event) => setMaximumAttempts(event.target.value)}
          />
          <label htmlFor={`${node.id}-retry-initial`}>
            Initial interval (seconds)
          </label>
          <input
            id={`${node.id}-retry-initial`}
            type="number"
            min={0.001}
            max={3600}
            step="any"
            value={initialIntervalSeconds}
            onChange={(event) => setInitialIntervalSeconds(event.target.value)}
          />
          <label htmlFor={`${node.id}-retry-backoff`}>
            Backoff coefficient
          </label>
          <input
            id={`${node.id}-retry-backoff`}
            type="number"
            min={1}
            max={100}
            step="any"
            value={backoffCoefficient}
            onChange={(event) => setBackoffCoefficient(event.target.value)}
          />
          <label htmlFor={`${node.id}-retry-max-interval`}>
            Maximum interval (seconds, optional)
          </label>
          <input
            id={`${node.id}-retry-max-interval`}
            type="number"
            min={0.001}
            max={86400}
            step="any"
            value={maximumIntervalSeconds}
            placeholder="SDK default"
            onChange={(event) => setMaximumIntervalSeconds(event.target.value)}
          />
          <label htmlFor={`${node.id}-retry-non-retryable`}>
            Non-retryable error types (one per line)
          </label>
          <textarea
            id={`${node.id}-retry-non-retryable`}
            rows={3}
            value={nonRetryableText}
            spellCheck={false}
            placeholder="ApplicationError"
            onChange={(event) => setNonRetryableText(event.target.value)}
          />
          {problem && (
            <p className="project-error" role="alert">
              {problem}
            </p>
          )}
          <button type="submit">Apply retry policy</button>
        </fieldset>
        {/* Keep reset outside the locked fieldset so graph.v1 can recover a
            custom proof-authored policy back to the ADR 0073 descriptor pin. */}
        <button type="button" disabled={disabled} onClick={resetPinned}>
          Reset to descriptor defaults
        </button>
      </form>
    </section>
  );
}
