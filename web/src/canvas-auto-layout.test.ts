import { describe, expect, it } from "vitest";
import {
  assignLayers,
  autoLayoutDocument,
  layoutUnchanged,
} from "./canvas-auto-layout";
import type { ProjectDocument } from "./model";
import {
  insertGraphDecision,
  insertHttpStep,
  insertParallelBlock,
  parallelRegions,
} from "./workflow-edit-graph";

function linear(): ProjectDocument {
  return {
    nodes: [
      {
        id: "start",
        kind: "start",
        label: "Start",
        description: "",
        x: 100,
        y: 40,
      },
      {
        id: "a",
        kind: "approval",
        label: "A",
        description: "",
        x: 900,
        y: 40,
      },
      {
        id: "end",
        kind: "end",
        label: "End",
        description: "",
        x: 100,
        y: 700,
      },
    ],
    edges: [
      { id: "start-a", source: "start", target: "a" },
      { id: "a-end", source: "a", target: "end" },
    ],
  };
}

describe("canvas-auto-layout", () => {
  it("stacks a linear graph top-to-bottom without changing edges", () => {
    const before = linear();
    const after = autoLayoutDocument(before);
    expect(after.edges).toEqual(before.edges);
    expect(after.nodes.map((node) => node.id)).toEqual(
      before.nodes.map((node) => node.id),
    );
    const start = after.nodes.find((node) => node.id === "start")!;
    const a = after.nodes.find((node) => node.id === "a")!;
    const end = after.nodes.find((node) => node.id === "end")!;
    expect(start.y).toBeLessThan(a.y);
    expect(a.y).toBeLessThan(end.y);
    expect(Math.abs(start.x - a.x)).toBeLessThan(40);
  });

  it("returns the same document when already laid out", () => {
    const laidOut = autoLayoutDocument(linear());
    const again = autoLayoutDocument(laidOut);
    expect(again).toBe(laidOut);
    expect(
      layoutUnchanged(
        laidOut,
        new Map(
          laidOut.nodes.map((node) => [node.id, { x: node.x, y: node.y }]),
        ),
      ),
    ).toBe(true);
  });

  it("keeps decision branch targets side-by-side under the decision", () => {
    const base = linear();
    const withHttp = insertHttpStep(base, "a");
    expect(withHttp.ok).toBe(true);
    if (!withHttp.ok) return;
    const decided = insertGraphDecision(withHttp.document, "a");
    expect(decided.ok).toBe(true);
    if (!decided.ok) return;
    // Scramble positions
    const scrambled: ProjectDocument = {
      nodes: decided.document.nodes.map((node, index) => ({
        ...node,
        x: 80 + index * 30,
        y: 40 + (index % 2) * 20,
      })),
      edges: decided.document.edges,
    };
    const laidOut = autoLayoutDocument(scrambled);
    const decision = laidOut.nodes.find((node) => node.kind === "decision")!;
    const outs = laidOut.edges
      .filter((edge) => edge.source === decision.id)
      .sort((left, right) =>
        (left.label ?? "").localeCompare(right.label ?? ""),
      );
    expect(outs.length).toBeGreaterThanOrEqual(2);
    const leftTarget = laidOut.nodes.find(
      (node) => node.id === outs[0]!.target,
    )!;
    const rightTarget = laidOut.nodes.find(
      (node) => node.id === outs[outs.length - 1]!.target,
    )!;
    expect(decision.y).toBeLessThan(leftTarget.y);
    expect(leftTarget.x).not.toBe(rightTarget.x);
  });

  it("places parallel branches in columns between fork and join", () => {
    const base = linear();
    const withHttp = insertHttpStep(base, "a");
    expect(withHttp.ok).toBe(true);
    if (!withHttp.ok) return;
    const forked = insertParallelBlock(withHttp.document, "a");
    expect(forked.ok).toBe(true);
    if (!forked.ok) return;
    const scrambled: ProjectDocument = {
      nodes: forked.document.nodes.map((node, index) => ({
        ...node,
        x: 100 + (index % 3) * 40,
        y: 50 + index * 15,
      })),
      edges: forked.document.edges,
    };
    const laidOut = autoLayoutDocument(scrambled);
    const region = parallelRegions(laidOut)[0]!;
    expect(region.joinId).toBeTruthy();
    const fork = laidOut.nodes.find((node) => node.id === region.forkId)!;
    const join = laidOut.nodes.find((node) => node.id === region.joinId)!;
    expect(fork.y).toBeLessThan(join.y);
    expect(Math.abs(fork.x - join.x)).toBeLessThan(1);

    const columns = region.branches.map((branch) => {
      const nodes = branch.nodeIds.map(
        (id) => laidOut.nodes.find((node) => node.id === id)!,
      );
      return nodes;
    });
    expect(columns.length).toBeGreaterThanOrEqual(2);
    expect(columns[0]![0]!.x).toBeLessThan(columns[1]![0]!.x);
    for (const column of columns) {
      for (const node of column) {
        expect(node.y).toBeGreaterThan(fork.y);
        expect(node.y).toBeLessThan(join.y);
      }
    }

    const ranks = assignLayers(laidOut);
    expect(ranks.get(region.forkId)!).toBeLessThan(ranks.get(region.joinId!)!);
  });

  it("does not alter edge topology or node payloads", () => {
    const base = linear();
    const withHttp = insertHttpStep(base, "a");
    expect(withHttp.ok).toBe(true);
    if (!withHttp.ok) return;
    const decided = insertGraphDecision(withHttp.document, "a");
    expect(decided.ok).toBe(true);
    if (!decided.ok) return;
    const before = decided.document;
    const after = autoLayoutDocument(before);
    expect(after.edges).toEqual(before.edges);
    for (const node of before.nodes) {
      const next = after.nodes.find((item) => item.id === node.id)!;
      expect(next.kind).toBe(node.kind);
      expect(next.label).toBe(node.label);
      expect(next.http).toEqual(node.http);
      expect(next.decisionConfig).toEqual(node.decisionConfig);
    }
  });
});
