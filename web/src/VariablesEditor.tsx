/** Properties editor for Workflow Variables (`set_data` / visual update). */
import { useState } from "react";
import type { ProjectDocument, ProjectNode } from "./model";
import type { GraphRun } from "./ProjectsGraphEditors";
import {
  VARIABLE_VALUE_TYPES,
  defaultVariableAssign,
  priorStepOptions,
  setVariableAssign,
  type VariableAssignConfig,
  type VariableValueType,
} from "./variables-edit";

function literalDraft(config: VariableAssignConfig): string {
  if (config.source.kind !== "literal") return "";
  if (typeof config.source.value === "string") return config.source.value;
  if (typeof config.source.value === "boolean")
    return config.source.value ? "true" : "false";
  return String(config.source.value);
}

function parseLiteral(
  valueType: VariableValueType,
  raw: string,
):
  | { ok: true; value: string | number | boolean }
  | { ok: false; message: string } {
  const text = raw.trim();
  if (valueType === "string") return { ok: true, value: raw };
  if (valueType === "boolean") {
    if (text === "true") return { ok: true, value: true };
    if (text === "false") return { ok: true, value: false };
    return { ok: false, message: "Enter true or false." };
  }
  if (text === "" || !/^-?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(text))
    return { ok: false, message: "Enter a finite number." };
  const value = Number(text);
  if (!Number.isFinite(value))
    return { ok: false, message: "Enter a finite number." };
  if (valueType === "integer") {
    if (!Number.isInteger(value) || !Number.isSafeInteger(value))
      return { ok: false, message: "Enter a safe integer." };
  }
  return { ok: true, value };
}

export default function VariablesEditor({
  document,
  node,
  disabled,
  graphRuntime,
  run,
}: {
  document: ProjectDocument;
  node: ProjectNode;
  disabled: boolean;
  graphRuntime: boolean;
  run: GraphRun;
}) {
  const initial = node.variable ?? defaultVariableAssign();
  const [name, setName] = useState(initial.name);
  const [valueType, setValueType] = useState<VariableValueType>(
    initial.valueType,
  );
  const [sourceKind, setSourceKind] = useState(initial.source.kind);
  const [literal, setLiteral] = useState(literalDraft(initial));
  const [inputPath, setInputPath] = useState(
    initial.source.kind === "input" ? initial.source.path : "/employee",
  );
  const [stepId, setStepId] = useState(
    initial.source.kind === "step" ? initial.source.nodeId : "",
  );
  const [stepPath, setStepPath] = useState(
    initial.source.kind === "step" ? initial.source.path : "/status_code",
  );
  const [problem, setProblem] = useState("");
  const priors = priorStepOptions(document, node.id);

  return (
    <section
      className="graph-editor variables-authoring"
      aria-label="Workflow variable"
    >
      <h4>Workflow variable</h4>
      <p className="decision-limit">
        Declare a schema-typed workflow variable and assign it from a literal or
        a prior workflow input / step path (same sources as{" "}
        <code>$binding</code>). Secrets are rejected. proof.v1 and graph.v1 do
        not execute <code>set_data</code> yet — keep this on a linear proof
        authoring path (ADR 0073 rejects it under graph.v1).
      </p>
      {graphRuntime && (
        <p className="project-notice" role="status">
          This workflow already uses graph.v1 control nodes. Variables assign
          steps will be rejected at graph validation until Decision, parallel,
          and join are removed.
        </p>
      )}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          let source: VariableAssignConfig["source"];
          if (sourceKind === "literal") {
            const parsed = parseLiteral(valueType, literal);
            if (!parsed.ok) {
              setProblem(parsed.message);
              return;
            }
            source = { kind: "literal", value: parsed.value };
          } else if (sourceKind === "input") {
            source = { kind: "input", path: inputPath.trim() };
          } else {
            source = {
              kind: "step",
              nodeId: stepId,
              path: stepPath.trim(),
            };
          }
          const config: VariableAssignConfig = {
            name: name.trim(),
            valueType,
            source,
          };
          const preview = setVariableAssign(document, node.id, config);
          if (!preview.ok) {
            setProblem(preview.message);
            return;
          }
          setProblem("");
          run(
            (current) => setVariableAssign(current, node.id, config),
            `Variable “${config.name}” (${config.valueType}) assigned from ${config.source.kind}.`,
          );
        }}
      >
        <label htmlFor={`${node.id}-variable-name`}>Variable name</label>
        <input
          id={`${node.id}-variable-name`}
          value={name}
          disabled={disabled}
          maxLength={64}
          onChange={(event) => {
            setName(event.target.value);
            setProblem("");
          }}
        />
        <label htmlFor={`${node.id}-variable-type`}>Schema type</label>
        <select
          id={`${node.id}-variable-type`}
          value={valueType}
          disabled={disabled}
          onChange={(event) => {
            setValueType(event.target.value as VariableValueType);
            setProblem("");
          }}
        >
          {VARIABLE_VALUE_TYPES.map((type) => (
            <option key={type} value={type}>
              {type}
            </option>
          ))}
        </select>
        <label htmlFor={`${node.id}-variable-source`}>Value source</label>
        <select
          id={`${node.id}-variable-source`}
          value={sourceKind}
          disabled={disabled}
          onChange={(event) => {
            setSourceKind(
              event.target.value as VariableAssignConfig["source"]["kind"],
            );
            setProblem("");
          }}
        >
          <option value="literal">Literal</option>
          <option value="input">Workflow input (JSON Pointer)</option>
          <option value="step">Prior step output (JSON Pointer)</option>
        </select>
        {sourceKind === "literal" && (
          <>
            <label htmlFor={`${node.id}-variable-literal`}>Literal value</label>
            <input
              id={`${node.id}-variable-literal`}
              value={literal}
              disabled={disabled}
              maxLength={256}
              onChange={(event) => {
                setLiteral(event.target.value);
                setProblem("");
              }}
            />
          </>
        )}
        {sourceKind === "input" && (
          <>
            <label htmlFor={`${node.id}-variable-input-path`}>Input path</label>
            <input
              id={`${node.id}-variable-input-path`}
              value={inputPath}
              disabled={disabled}
              maxLength={2048}
              onChange={(event) => {
                setInputPath(event.target.value);
                setProblem("");
              }}
            />
          </>
        )}
        {sourceKind === "step" && (
          <>
            <label htmlFor={`${node.id}-variable-step`}>Prior step</label>
            <select
              id={`${node.id}-variable-step`}
              value={stepId}
              disabled={disabled || priors.length === 0}
              onChange={(event) => {
                setStepId(event.target.value);
                setProblem("");
              }}
            >
              <option value="">Select a step</option>
              {priors.map((prior) => (
                <option key={prior.id} value={prior.id}>
                  {prior.label} ({prior.id})
                </option>
              ))}
            </select>
            <label htmlFor={`${node.id}-variable-step-path`}>Output path</label>
            <input
              id={`${node.id}-variable-step-path`}
              value={stepPath}
              disabled={disabled}
              maxLength={2048}
              onChange={(event) => {
                setStepPath(event.target.value);
                setProblem("");
              }}
            />
          </>
        )}
        {problem && (
          <p className="project-notice" role="alert">
            {problem}
          </p>
        )}
        <button type="submit" disabled={disabled}>
          Apply variable
        </button>
      </form>
      <p className="decision-limit">
        Later steps and decisions can keep using existing <code>input</code>/
        <code>step</code> bindings where those surfaces already allow them. Do
        not put secrets into assign mappings or history.
      </p>
    </section>
  );
}
