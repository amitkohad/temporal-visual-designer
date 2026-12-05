import { describe, expect, it } from "vitest";
import {
  clampGroupDelta,
  clientToWorld,
  nodeIntersectsRect,
  normalizeRect,
  repairSelectedIds,
} from "./canvas-selection";

describe("canvas selection geometry", () => {
  it("normalizes marquee corners regardless of drag direction", () => {
    expect(normalizeRect({ x: 40, y: 10 }, { x: 10, y: 50 })).toEqual({
      x1: 10,
      y1: 10,
      x2: 40,
      y2: 50,
    });
  });

  it("maps client coordinates through zoom into world space", () => {
    const world = { left: 100, top: 50 } as DOMRect;
    expect(clientToWorld(160, 90, world, 0.5)).toEqual({ x: 120, y: 80 });
  });

  it("detects node hit boxes that intersect a marquee", () => {
    const rect = { x1: 100, y1: 100, x2: 200, y2: 200 };
    expect(nodeIntersectsRect({ x: 150, y: 150 }, 32, rect)).toBe(true);
    expect(nodeIntersectsRect({ x: 40, y: 40 }, 32, rect)).toBe(false);
    expect(nodeIntersectsRect({ x: 80, y: 150 }, 32, rect)).toBe(true);
  });

  it("clamps a shared delta so relative spacing survives bounds", () => {
    const nodes = [
      { id: "a", x: 100, y: 100 },
      { id: "b", x: 200, y: 100 },
    ];
    expect(clampGroupDelta(nodes, ["a", "b"], -50, 0)).toEqual({
      dx: -20,
      dy: 0,
    });
    expect(clampGroupDelta(nodes, ["a", "b"], 0, -100)).toEqual({
      dx: 0,
      dy: -60,
    });
    expect(clampGroupDelta(nodes, ["a"], Number.NaN, 10)).toEqual({
      dx: 0,
      dy: 0,
    });
  });

  it("repairs selection after nodes disappear", () => {
    expect(
      repairSelectedIds([{ id: "start" }, { id: "end" }], "missing", [
        "missing",
        "end",
      ]),
    ).toEqual({ selectedId: "start", selectedIds: ["start", "end"] });
  });
});
