/** Configure Invoke Child Workflow (proof.v1): target workflow, await/abandon, input. */
import { useState } from "react";
import {
  childWorkflowConfigProblem,
  defaultChildWorkflowConfig,
  setChildWorkflowConfig,
  type ChildCompletion,
  type ChildWorkflowConfig,
} from "./child-workflow";
import type { ProjectNode } from "./model";
import type { JsonObject } from "./project-api";
import type { GraphRun } from "./ProjectsGraphEditors";

export function ChildWorkflowEditor({
  node,
  workflowIds,
  currentWorkflowId,
  disabled,
  graphRuntime,
  run,
}: {
  node: ProjectNode;
  workflowIds: readonly string[];
  currentWorkflowId: string;
  disabled: boolean;
  graphRuntime: boolean;
  run: GraphRun;
}) {
  const initial = node.childWorkflow ?? defaultChildWorkflowConfig();
  const [workflowId, setWorkflowId] = useState(initial.workflowId);
  const [completion, setCompletion] = useState<ChildCompletion>(
    initial.completion,
  );
  const [inputText, setInputText] = useState(
    JSON.stringify(initial.input, null, 2),
  );
  const [problem, setProblem] = useState("");
  const choices = workflowIds.filter((id) => id !== currentWorkflowId);

  function submit(event: React.FormEvent) {
    event.preventDefault();
    let input: JsonObject = {};
    if (inputText.trim() !== "") {
      try {
        const parsed: unknown = JSON.parse(inputText);
        if (
          typeof parsed !== "object" ||
          parsed === null ||
          Array.isArray(parsed)
        ) {
          setProblem("Child input must be a JSON object.");
          return;
        }
        input = parsed as JsonObject;
      } catch {
        setProblem("Child input is not valid JSON.");
        return;
      }
    }
    const config: ChildWorkflowConfig = {
      workflowId: workflowId.trim(),
      completion,
      input,
    };
    const message = childWorkflowConfigProblem(
      config,
      workflowIds,
      currentWorkflowId,
    );
    if (message) {
      setProblem(message);
      return;
    }
    setProblem("");
    run(
      (document) =>
        setChildWorkflowConfig(
          document,
          node.id,
          config,
          workflowIds,
          currentWorkflowId,
        ),
      completion === "await"
        ? `Child workflow bound to ${config.workflowId} (await result).`
        : `Child workflow bound to ${config.workflowId} (abandon / fire-and-forget).`,
    );
  }

  return (
    <section
      className="graph-editor child-workflow-authoring"
      aria-label="Child workflow settings"
    >
      <h4>Invoke Child Workflow</h4>
      <p className="decision-limit">
        Starts another workflow from this project release as a Temporal child (
        <code>child_workflow</code>). proof.v1 only — ADR 0073 rejects this kind
        in graph.v1. Await waits for the child and propagates failure; abandon
        uses <code>ParentClosePolicy.ABANDON</code> (fire-and-forget).
      </p>
      {graphRuntime && (
        <p className="project-notice" role="status">
          This workflow already uses graph.v1 control nodes. Child workflow will
          be rejected at graph validation until those nodes are removed.
        </p>
      )}
      {choices.length === 0 && (
        <p className="project-notice" role="status">
          Add another workflow to this project before binding a child. The
          target must be a different workflow_id in the same project.
        </p>
      )}
      <form onSubmit={submit}>
        <fieldset disabled={disabled}>
          <label htmlFor={`${node.id}-child-workflow`}>Target workflow</label>
          <select
            id={`${node.id}-child-workflow`}
            value={workflowId}
            onChange={(event) => {
              setWorkflowId(event.target.value);
              setProblem("");
            }}
          >
            <option value="">Choose…</option>
            {choices.map((id) => (
              <option key={id} value={id}>
                {id}
              </option>
            ))}
            {workflowId && !choices.includes(workflowId) && (
              <option value={workflowId}>{workflowId} (missing)</option>
            )}
          </select>
          <label htmlFor={`${node.id}-child-completion`}>Completion</label>
          <select
            id={`${node.id}-child-completion`}
            value={completion}
            onChange={(event) =>
              setCompletion(event.target.value as ChildCompletion)
            }
          >
            <option value="await">Await result</option>
            <option value="abandon">Abandon (fire-and-forget)</option>
          </select>
          <label htmlFor={`${node.id}-child-input`}>
            Child input (JSON object)
          </label>
          <textarea
            id={`${node.id}-child-input`}
            value={inputText}
            onChange={(event) => {
              setInputText(event.target.value);
              setProblem("");
            }}
            spellCheck={false}
            rows={4}
          />
          {problem && (
            <p className="project-notice" role="alert">
              {problem}
            </p>
          )}
          <button type="submit">Apply child workflow</button>
        </fieldset>
      </form>
    </section>
  );
}
