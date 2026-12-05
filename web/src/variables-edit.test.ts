import { describe, expect, it } from "vitest";
import type { ProjectDocument } from "./model";
import {
  defaultVariableAssign,
  insertSetDataStep,
  parseVariableAssign,
  setVariableAssign,
  variableAssignProblem,
  variableMappingFields,
} from "./variables-edit";

function linear(): ProjectDocument {
  return {
    nodes: [
      {
        id: "start",
        kind: "start",
        label: "Start",
        description: "",
        x: 200,
        y: 80,
      },
      {
        id: "end",
        kind: "end",
        label: "End",
        description: "",
        x: 200,
        y: 400,
      },
    ],
    edges: [{ id: "start-end", source: "start", target: "end" }],
  };
}

describe("variables-edit", () => {
  it("rejects secret-like names and mistyped literals", () => {
    expect(
      variableAssignProblem({
        ...defaultVariableAssign(),
        name: "api_key",
      }),
    ).toMatch(/secret/i);
    expect(
      variableAssignProblem({
        name: "count",
        valueType: "integer",
        source: { kind: "literal", value: 1.5 },
      }),
    ).toMatch(/integer/i);
    expect(
      variableAssignProblem({
        name: "ok",
        valueType: "boolean",
        source: { kind: "literal", value: "true" },
      }),
    ).toMatch(/true\/false/i);
  });

  it("round-trips mapping fields through parse", () => {
    const config = {
      name: "request_status",
      valueType: "string" as const,
      source: { kind: "literal" as const, value: "Rejected" },
    };
    expect(parseVariableAssign(variableMappingFields(config))).toEqual(config);
    const fromStep = {
      name: "code",
      valueType: "integer" as const,
      source: {
        kind: "step" as const,
        nodeId: "http-1",
        path: "/status_code",
      },
    };
    expect(parseVariableAssign(variableMappingFields(fromStep))).toEqual(
      fromStep,
    );
  });

  it("inserts a set_data assign and updates the typed value", () => {
    const inserted = insertSetDataStep(linear(), "start");
    expect(inserted.ok).toBe(true);
    if (!inserted.ok) return;
    const node = inserted.document.nodes.find((item) => item.kind === "update");
    expect(node?.variable).toEqual(defaultVariableAssign());
    const next = setVariableAssign(inserted.document, inserted.selectedId, {
      name: "department",
      valueType: "string",
      source: { kind: "input", path: "/employee/department" },
    });
    expect(next.ok).toBe(true);
    if (!next.ok) return;
    expect(
      next.document.nodes.find((item) => item.id === inserted.selectedId)
        ?.variable,
    ).toEqual({
      name: "department",
      valueType: "string",
      source: { kind: "input", path: "/employee/department" },
    });
  });
});
