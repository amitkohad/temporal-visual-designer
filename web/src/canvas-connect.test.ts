import { describe, expect, it } from "vitest";
import {
  AUTO_CONNECT_RADIUS,
  completeConnectorDrop,
  connectionProblem,
  connectPorts,
  deleteConnector,
  findNearestValidPort,
  namedPortsForNode,
  portAnchors,
  rewireEdge,
} from "./canvas-connect";
import type { ProjectDocument } from "./model";
import {
  insertGraphDecision,
  insertHttpStep,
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
        x: 200,
        y: 80,
      },
      {
        id: "a",
        kind: "approval",
        label: "A",
        description: "",
        x: 200,
        y: 200,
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
      { id: "start-a", source: "start", target: "a" },
      { id: "a-end", source: "a", target: "end" },
    ],
  };
}

describe("canvas-connect ports", () => {
  it("lists decision and join ports from config and edges", () => {
    const base = linear();
    const withHttp = insertHttpStep(base, "a");
    expect(withHttp.ok).toBe(true);
    if (!withHttp.ok) return;
    const withDecision = insertGraphDecision(withHttp.document, "a");
    expect(withDecision.ok).toBe(true);
    if (!withDecision.ok) return;
    const decision = withDecision.document.nodes.find(
      (node) => node.kind === "decision",
    )!;
    const ports = namedPortsForNode(withDecision.document, decision.id)!;
    expect(ports.inputs).toEqual(["in"]);
    expect(ports.outputs).toEqual(
      expect.arrayContaining([
        ...decision.decisionConfig!.rules.map((rule) => rule.port),
        decision.decisionConfig!.defaultPort,
      ]),
    );

    const withFork = insertParallelBlock(withHttp.document, "a");
    expect(withFork.ok).toBe(true);
    if (!withFork.ok) return;
    const fork = withFork.document.nodes.find(
      (node) => node.kind === "parallel",
    )!;
    const join = withFork.document.nodes.find((node) => node.kind === "join")!;
    expect(namedPortsForNode(withFork.document, fork.id)?.outputs).toEqual([
      "branch_1",
      "branch_2",
    ]);
    expect(namedPortsForNode(withFork.document, join.id)?.inputs).toEqual([
      "branch_1",
      "branch_2",
    ]);
  });

  it("places input anchors above and output anchors below nodes", () => {
    const anchors = portAnchors(linear());
    const startOut = anchors.find(
      (item) => item.nodeId === "start" && item.side === "out",
    )!;
    const endIn = anchors.find(
      (item) => item.nodeId === "end" && item.side === "in",
    )!;
    expect(startOut.y).toBeGreaterThan(80);
    expect(endIn.y).toBeLessThan(360);
    expect(
      anchors.some((item) => item.nodeId === "start" && item.side === "in"),
    ).toBe(false);
    expect(
      anchors.some((item) => item.nodeId === "end" && item.side === "out"),
    ).toBe(false);
  });
});

describe("canvas-connect connect / rewire / delete", () => {
  it("refuses a second predecessor on a non-join step", () => {
    const document: ProjectDocument = {
      nodes: [
        ...linear().nodes,
        {
          id: "b",
          kind: "approval",
          label: "B",
          description: "",
          x: 400,
          y: 200,
        },
      ],
      edges: [
        { id: "start-a", source: "start", target: "a" },
        { id: "a-end", source: "a", target: "end" },
      ],
    };
    expect(connectionProblem(document, "b", "out", "a", "in")).toMatch(
      /predecessor/i,
    );
    expect(connectionProblem(document, "start", "out", "end", "in")).toMatch(
      /already has a connector/i,
    );
  });

  it("rewires a linear edge onto a free neighbor and blocks orphaning", () => {
    const document: ProjectDocument = {
      nodes: [
        ...linear().nodes,
        {
          id: "b",
          kind: "approval",
          label: "B",
          description: "",
          x: 400,
          y: 200,
        },
      ],
      edges: [
        { id: "start-a", source: "start", target: "a" },
        { id: "a-end", source: "a", target: "end" },
        { id: "start-b", source: "start", target: "b" },
      ],
    };
    // start already has an outgoing on "out" — cannot connect again
    expect(connectPorts(document, "start", "out", "end", "in").ok).toBe(false);

    const orphan = rewireEdge(document, "a-end", "target", "b", "in");
    expect(orphan.ok).toBe(false);
    if (!orphan.ok) expect(orphan.message).toMatch(/unreachable/i);

    // Give end a second inbound via b, then rewire a away from end onto b fails
    // because b already has predecessor. Instead delete start-b first path:
    const freed: ProjectDocument = {
      nodes: document.nodes,
      edges: [
        { id: "start-a", source: "start", target: "a" },
        { id: "a-end", source: "a", target: "end" },
        { id: "b-end", source: "b", target: "end" },
      ],
    };
    // end is join-like with 2 preds — non-join still only allows one pred
    expect(connectionProblem(freed, "a", "out", "b", "in", "a-end")).toBeNull();
    const moved = rewireEdge(freed, "a-end", "target", "b", "in");
    expect(moved.ok).toBe(true);
    if (!moved.ok) return;
    expect(
      moved.document.edges.find((edge) => edge.id === "a-end")?.target,
    ).toBe("b");
    // end still reachable via b-end
    expect(moved.document.edges.some((edge) => edge.target === "end")).toBe(
      true,
    );
  });

  it("connects a free decision port only through rewire of existing branch edges", () => {
    const base = linear();
    const inserted = insertHttpStep(base, "a");
    expect(inserted.ok).toBe(true);
    if (!inserted.ok) return;
    const decided = insertGraphDecision(inserted.document, "a");
    expect(decided.ok).toBe(true);
    if (!decided.ok) return;
    const decision = decided.document.nodes.find(
      (node) => node.kind === "decision",
    )!;
    const matchEdge = decided.document.edges.find(
      (edge) => edge.source === decision.id && edge.label === "match",
    )!;
    const http = decided.document.nodes.find((node) => node.kind === "http")!;
    // match already targets http after insertGraphDecision; direct connect fails
    expect(
      connectPorts(decided.document, decision.id, "match", http.id, "in").ok,
    ).toBe(false);
    // Rewire default (→ end) onto http, which already has match as predecessor
    const defaultEdge = decided.document.edges.find(
      (edge) => edge.source === decision.id && edge.label === "default",
    )!;
    const rewired = rewireEdge(
      decided.document,
      defaultEdge.id,
      "target",
      http.id,
      "in",
    );
    expect(rewired.ok).toBe(false);
    if (!rewired.ok) expect(rewired.message).toMatch(/predecessor/i);
    expect(matchEdge.target).toBe(http.id);
  });

  it("rejects deleting decision and fork branch connectors", () => {
    const base = linear();
    const inserted = insertHttpStep(base, "a");
    expect(inserted.ok).toBe(true);
    if (!inserted.ok) return;
    const decided = insertGraphDecision(inserted.document, "a");
    expect(decided.ok).toBe(true);
    if (!decided.ok) return;
    const decisionEdge = decided.document.edges.find(
      (edge) =>
        decided.document.nodes.find((node) => node.id === edge.source)?.kind ===
        "decision",
    )!;
    const blocked = deleteConnector(decided.document, decisionEdge.id);
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.message).toMatch(/decision/i);

    const forked = insertParallelBlock(inserted.document, "a");
    expect(forked.ok).toBe(true);
    if (!forked.ok) return;
    const forkEdge = forked.document.edges.find(
      (edge) =>
        forked.document.nodes.find((node) => node.id === edge.source)?.kind ===
        "parallel",
    )!;
    const forkBlocked = deleteConnector(forked.document, forkEdge.id);
    expect(forkBlocked.ok).toBe(false);
    if (!forkBlocked.ok) expect(forkBlocked.message).toMatch(/parallel/i);
  });

  it("deletes a redundant connector when the target stays reachable", () => {
    const document: ProjectDocument = {
      nodes: [
        {
          id: "start",
          kind: "start",
          label: "Start",
          description: "",
          x: 100,
          y: 80,
        },
        {
          id: "a",
          kind: "approval",
          label: "A",
          description: "",
          x: 100,
          y: 200,
        },
        {
          id: "end",
          kind: "end",
          label: "End",
          description: "",
          x: 100,
          y: 360,
        },
      ],
      // Two edges into end via a diamond is invalid for non-join; use a
      // redundant edge into a node that already has another inbound — not
      // representable under single-pred. Instead delete is only allowed when
      // another edge already targets the same node (e.g. after a bad state).
      // Craft explicitly:
      edges: [
        { id: "start-a", source: "start", target: "a" },
        { id: "a-end", source: "a", target: "end" },
        { id: "extra-end", source: "start", target: "end" },
      ],
    };
    const deleted = deleteConnector(document, "extra-end");
    expect(deleted.ok).toBe(true);
    if (!deleted.ok) return;
    expect(deleted.document.edges.map((edge) => edge.id)).toEqual([
      "start-a",
      "a-end",
    ]);
  });

  it("auto-connects when the drop point is near a valid input", () => {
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
          id: "a",
          kind: "approval",
          label: "A",
          description: "",
          x: 200,
          y: 220,
        },
        {
          id: "loose",
          kind: "approval",
          label: "Loose",
          description: "",
          x: 420,
          y: 220,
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
      edges: [
        { id: "start-a", source: "start", target: "a" },
        { id: "a-end", source: "a", target: "end" },
      ],
    };
    const looseIn = portAnchors(document).find(
      (item) => item.nodeId === "loose" && item.side === "in",
    )!;
    const near = findNearestValidPort(
      document,
      { nodeId: "a", port: "out", side: "out" },
      looseIn.x + 10,
      looseIn.y + 5,
      AUTO_CONNECT_RADIUS,
      "a-end",
    );
    expect(near?.nodeId).toBe("loose");
    const completed = completeConnectorDrop(
      document,
      { sourceId: "a", sourcePort: "out", replaceEdgeId: "a-end" },
      looseIn.nodeId,
      looseIn.port,
    );
    // orphan end — should fail
    expect(completed.ok).toBe(false);

    // Give end another inbound first
    const safe: ProjectDocument = {
      nodes: document.nodes,
      edges: [
        ...document.edges,
        { id: "loose-end", source: "loose", target: "end" },
      ],
    };
    const ok = completeConnectorDrop(
      safe,
      { sourceId: "a", sourcePort: "out", replaceEdgeId: "a-end" },
      "loose",
      "in",
    );
    expect(ok.ok).toBe(true);
    if (!ok.ok) return;
    expect(ok.document.edges.find((edge) => edge.id === "a-end")?.target).toBe(
      "loose",
    );
  });

  it("blocks connecting into a parallel block from outside", () => {
    const base = linear();
    const inserted = insertHttpStep(base, "a");
    expect(inserted.ok).toBe(true);
    if (!inserted.ok) return;
    const forked = insertParallelBlock(inserted.document, "a");
    expect(forked.ok).toBe(true);
    if (!forked.ok) return;
    const inner = forked.document.nodes.find(
      (node) => node.kind === "approval" && node.id !== "a",
    )!;
    const problem = connectionProblem(
      forked.document,
      "start",
      "out",
      inner.id,
      "in",
      "start-a",
    );
    expect(problem).toMatch(/parallel/i);
  });
});
