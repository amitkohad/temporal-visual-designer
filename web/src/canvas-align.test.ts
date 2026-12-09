import { describe, expect, it } from "vitest";
import {
  alignNodes,
  applyNodePlacements,
  distributeNodes,
  snapNodesToGrid,
} from "./canvas-align";
import { editorReducer, initialState } from "./model";

const sample = [
  { id: "a", x: 100, y: 100, radius: 20 },
  { id: "b", x: 300, y: 180, radius: 20 },
  { id: "c", x: 500, y: 140, radius: 20 },
];

describe("canvas align and distribute", () => {
  it("aligns left/center/right using edge-aware bounds", () => {
    const left = alignNodes(sample, ["a", "b", "c"], "left")!;
    expect(left.map((p) => p.x)).toEqual([100, 100, 100]);
    const right = alignNodes(sample, ["a", "b", "c"], "right")!;
    expect(right.map((p) => p.x)).toEqual([500, 500, 500]);
    const center = alignNodes(sample, ["a", "b", "c"], "center")!;
    expect(center.every((p) => p.x === 300)).toBe(true);
  });

  it("aligns top/middle/bottom", () => {
    const top = alignNodes(sample, ["a", "b", "c"], "top")!;
    expect(top.map((p) => p.y)).toEqual([100, 100, 100]);
    const bottom = alignNodes(sample, ["a", "b", "c"], "bottom")!;
    expect(bottom.map((p) => p.y)).toEqual([180, 180, 180]);
    const middle = alignNodes(sample, ["a", "b", "c"], "middle")!;
    expect(middle.every((p) => p.y === 140)).toBe(true);
  });

  it("requires two nodes to align and three to distribute", () => {
    expect(alignNodes(sample, ["a"], "left")).toBeNull();
    expect(distributeNodes(sample, ["a", "b"], "horizontal")).toBeNull();
  });

  it("distributes horizontally and vertically between extremes", () => {
    const horizontal = distributeNodes(
      [
        { id: "a", x: 100, y: 200 },
        { id: "b", x: 140, y: 250 },
        { id: "c", x: 300, y: 210 },
      ],
      ["a", "b", "c"],
      "horizontal",
    )!;
    expect(horizontal.find((p) => p.id === "a")).toMatchObject({ x: 100 });
    expect(horizontal.find((p) => p.id === "c")).toMatchObject({ x: 300 });
    expect(horizontal.find((p) => p.id === "b")).toMatchObject({ x: 200 });

    const vertical = distributeNodes(
      [
        { id: "a", x: 100, y: 100 },
        { id: "b", x: 180, y: 120 },
        { id: "c", x: 120, y: 300 },
      ],
      ["a", "b", "c"],
      "vertical",
    )!;
    expect(vertical.find((p) => p.id === "b")).toMatchObject({ y: 200 });
  });

  it("snaps centers to the canvas grid", () => {
    const snapped = snapNodesToGrid(
      [{ id: "a", x: 113, y: 251 }],
      ["a"],
      24,
    )!;
    expect(snapped[0]).toEqual({ id: "a", x: 120, y: 240 });
  });

  it("placeMany commits one history entry and keeps selection", () => {
    const original = initialState();
    const selected = editorReducer(original, {
      type: "selectMany",
      ids: ["approval", "decision", "reference"],
      primary: "decision",
    });
    const placements = alignNodes(
      selected.document.nodes,
      selected.selectedIds,
      "left",
    )!;
    const aligned = editorReducer(selected, {
      type: "placeMany",
      positions: placements,
    });
    expect(aligned.past).toHaveLength(1);
    expect(aligned.selectedIds).toEqual(selected.selectedIds);
    const xs = aligned.document.nodes
      .filter((node) => selected.selectedIds.includes(node.id))
      .map((node) => node.x);
    expect(new Set(xs).size).toBe(1);
    expect(aligned.document.edges).toBe(original.document.edges);
    const undone = editorReducer(aligned, { type: "undo" });
    expect(undone.document).toBe(selected.document);
    expect(undone.past).toHaveLength(0);
  });

  it("applyNodePlacements is immutable and targeted", () => {
    const next = applyNodePlacements(sample, [{ id: "b", x: 10, y: 20 }]);
    expect(next.find((n) => n.id === "b")).toMatchObject({ x: 10, y: 20 });
    expect(next.find((n) => n.id === "a")).toBe(sample[0]);
  });
});
