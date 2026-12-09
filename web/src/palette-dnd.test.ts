import { describe, expect, it } from "vitest";
import {
  clampPalettePlacement,
  evaluatePaletteDrop,
  placeNodeAt,
  PALETTE_HIT_RADIUS,
} from "./palette-dnd";
import type { ProjectDocument } from "./model";
import {
  insertGraphDecision,
  insertParallelBlock,
} from "./workflow-edit-graph";

function linear(): ProjectDocument {
  return {
    nodes: [
      {
        id: "start",
        kind: "start",
        label: "Start",
        description: "",
        x: 400,
        y: 80,
      },
      {
        id: "end",
        kind: "end",
        label: "End",
        description: "",
        x: 400,
        y: 400,
      },
    ],
    edges: [{ id: "start-end", source: "start", target: "end" }],
  };
}

describe("palette drag-drop target evaluation", () => {
  it("accepts Decision drop near start and places at the drop point", () => {
    const document = linear();
    const evaluation = evaluatePaletteDrop({
      kind: "decision",
      document,
      worldX: 410,
      worldY: 90,
      graphRuntime: false,
    });
    expect(evaluation).toEqual({
      targetId: "start",
      valid: true,
      mode: "insert",
      reason: null,
    });
    const placed = placeNodeAt(document, "start", 900, 500);
    expect(placed.nodes.find((node) => node.id === "start")).toMatchObject({
      x: 900,
      y: 500,
    });
    expect(clampPalettePlacement(10, 10)).toEqual({ x: 80, y: 40 });
  });

  it("marks Decision invalid inside a parallel branch", () => {
    const withFork = insertParallelBlock(linear(), "start");
    expect(withFork.ok).toBe(true);
    if (!withFork.ok) return;
    const branch = withFork.document.nodes.find(
      (node) => node.kind === "approval",
    );
    expect(branch).toBeTruthy();
    const evaluation = evaluatePaletteDrop({
      kind: "decision",
      document: withFork.document,
      worldX: branch!.x,
      worldY: branch!.y,
      graphRuntime: true,
    });
    expect(evaluation.valid).toBe(false);
    expect(evaluation.targetId).toBe(branch!.id);
    expect(evaluation.reason).toMatch(/parallel/i);
  });

  it("rejects Wait once graph.v1 control nodes exist", () => {
    const withDecision = insertGraphDecision(linear(), "start");
    expect(withDecision.ok).toBe(true);
    if (!withDecision.ok) return;
    const evaluation = evaluatePaletteDrop({
      kind: "wait",
      document: withDecision.document,
      worldX: 400,
      worldY: 80,
      graphRuntime: true,
    });
    expect(evaluation.valid).toBe(false);
    expect(evaluation.reason).toMatch(/proof\.v1/i);
  });

  it("snaps insert to the nearest valid anchor when not over a node", () => {
    const document = linear();
    const evaluation = evaluatePaletteDrop({
      kind: "wait",
      document,
      worldX: 400,
      worldY: 80 + PALETTE_HIT_RADIUS + 20,
      graphRuntime: false,
    });
    expect(evaluation.valid).toBe(true);
    expect(evaluation.targetId).toBe("start");
  });

  it("configures Retry only on HTTP nodes", () => {
    const document: ProjectDocument = {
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
          id: "http-1",
          kind: "http",
          label: "HTTP",
          description: "",
          x: 200,
          y: 200,
          http: {
            connectionId: "c",
            connectionRevision: "v1",
            fixtureDigest: `sha256:${"a".repeat(64)}`,
            method: "GET",
            path: "/",
            jsonBody: null,
          },
        },
        {
          id: "end",
          kind: "end",
          label: "End",
          description: "",
          x: 200,
          y: 360,
        },
      ],
      edges: [
        { id: "a", source: "start", target: "http-1" },
        { id: "b", source: "http-1", target: "end" },
      ],
    };
    expect(
      evaluatePaletteDrop({
        kind: "retry",
        document,
        worldX: 200,
        worldY: 200,
        graphRuntime: false,
      }),
    ).toMatchObject({ targetId: "http-1", valid: true, mode: "configure" });
    expect(
      evaluatePaletteDrop({
        kind: "retry",
        document,
        worldX: 200,
        worldY: 80,
        graphRuntime: false,
      }),
    ).toMatchObject({ targetId: "start", valid: false, mode: "configure" });
  });
});
