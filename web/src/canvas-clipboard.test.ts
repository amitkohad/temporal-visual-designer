import { describe, expect, it } from "vitest";
import {
  copySelection,
  duplicateSelection,
  incompleteParallelSelection,
  PASTE_OFFSET,
  pasteClipboard,
  pasteProblem,
  type CanvasClipboard,
} from "./canvas-clipboard";
import { initialState, type ProjectDocument } from "./model";

function sample(): ProjectDocument {
  return structuredClone(initialState().document);
}

function withParallel(): ProjectDocument {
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
        id: "parallel-1",
        kind: "parallel",
        label: "Fork",
        description: "",
        x: 400,
        y: 180,
      },
      {
        id: "approval-a",
        kind: "approval",
        label: "A",
        description: "",
        x: 280,
        y: 280,
      },
      {
        id: "approval-b",
        kind: "approval",
        label: "B",
        description: "",
        x: 520,
        y: 280,
      },
      {
        id: "join-1",
        kind: "join",
        label: "Join",
        description: "",
        x: 400,
        y: 380,
      },
      {
        id: "end",
        kind: "end",
        label: "End",
        description: "",
        x: 400,
        y: 480,
      },
    ],
    edges: [
      { id: "s-p", source: "start", target: "parallel-1" },
      {
        id: "p-a",
        source: "parallel-1",
        target: "approval-a",
        label: "branch_0",
      },
      {
        id: "p-b",
        source: "parallel-1",
        target: "approval-b",
        label: "branch_1",
      },
      {
        id: "a-j",
        source: "approval-a",
        target: "join-1",
        targetPort: "branch_0",
      },
      {
        id: "b-j",
        source: "approval-b",
        target: "join-1",
        targetPort: "branch_1",
      },
      { id: "j-e", source: "join-1", target: "end" },
    ],
  };
}

describe("canvas clipboard", () => {
  it("copies selected mid-chain nodes with only local edges", () => {
    const document = sample();
    const result = copySelection(document, ["approval", "decision"]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.clipboard.nodes.map((node) => node.id).sort()).toEqual([
      "approval",
      "decision",
    ]);
    expect(result.clipboard.edges.map((edge) => edge.id).sort()).toEqual([
      "approval-decision",
    ]);
    expect(
      result.clipboard.edges.every(
        (edge) =>
          edge.source !== "start" &&
          edge.target !== "reference" &&
          edge.target !== "status",
      ),
    ).toBe(true);
  });

  it("rejects copying only start/end and incomplete parallel scaffolds", () => {
    expect(copySelection(sample(), ["start", "end"]).ok).toBe(false);
    const parallel = withParallel();
    expect(
      incompleteParallelSelection(
        parallel,
        new Set(["parallel-1", "approval-a"]),
      ),
    ).toBe(true);
    expect(copySelection(parallel, ["parallel-1", "approval-a"]).ok).toBe(
      false,
    );
    expect(copySelection(parallel, ["approval-a"]).ok).toBe(true);
  });

  it("pastes with remapped ids, offset, and intact local edges", () => {
    const document = sample();
    const copied = copySelection(document, ["approval", "decision"]);
    expect(copied.ok).toBe(true);
    if (!copied.ok) return;
    const pasted = pasteClipboard(document, copied.clipboard);
    expect(pasted.ok).toBe(true);
    if (!pasted.ok) return;
    expect(pasted.selectedIds).toHaveLength(2);
    expect(
      pasted.selectedIds.every((id) => !["approval", "decision"].includes(id)),
    ).toBe(true);
    const approval = pasted.document.nodes.find(
      (node) =>
        node.id === pasted.selectedIds[0] || node.label === "Manager approval",
    );
    const original = document.nodes.find((node) => node.id === "approval")!;
    const clone = pasted.document.nodes.find(
      (node) =>
        pasted.selectedIds.includes(node.id) && node.kind === "approval",
    )!;
    expect(clone.x).toBe(original.x + PASTE_OFFSET.dx);
    expect(clone.y).toBe(original.y + PASTE_OFFSET.dy);
    const local = pasted.document.edges.filter(
      (edge) =>
        pasted.selectedIds.includes(edge.source) &&
        pasted.selectedIds.includes(edge.target),
    );
    expect(local).toHaveLength(1);
    expect(approval).toBeTruthy();
  });

  it("remaps decisionConfig and variable step refs when sources are copied", () => {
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
          label: "Fetch",
          description: "",
          x: 200,
          y: 180,
          http: {
            connectionId: "c1",
            connectionRevision: "1",
            fixtureDigest: "deadbeef",
            method: "GET",
            path: "/x",
            jsonBody: null,
          },
        },
        {
          id: "decision-1",
          kind: "decision",
          label: "Route",
          description: "",
          x: 200,
          y: 280,
          decisionConfig: {
            defaultPort: "else",
            rules: [
              {
                port: "ok",
                left: { kind: "status_code", nodeId: "http-1" },
                op: "eq",
                right: 200,
              },
            ],
          },
        },
        {
          id: "update-1",
          kind: "update",
          label: "Set status",
          description: "",
          x: 360,
          y: 280,
          variable: {
            name: "status",
            valueType: "string",
            source: { kind: "step", nodeId: "http-1", path: "/body" },
          },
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
        { id: "s-h", source: "start", target: "http-1" },
        { id: "h-d", source: "http-1", target: "decision-1" },
        { id: "d-e", source: "decision-1", target: "end", label: "else" },
      ],
    };
    const copied = copySelection(document, [
      "http-1",
      "decision-1",
      "update-1",
    ]);
    expect(copied.ok).toBe(true);
    if (!copied.ok) return;
    // Paste into a proof-only host (no decision/parallel) so update is allowed.
    const host: ProjectDocument = {
      nodes: [
        {
          id: "start",
          kind: "start",
          label: "Start",
          description: "",
          x: 80,
          y: 80,
        },
        {
          id: "end",
          kind: "end",
          label: "End",
          description: "",
          x: 80,
          y: 200,
        },
      ],
      edges: [{ id: "s-e", source: "start", target: "end" }],
    };
    const pasted = pasteClipboard(host, copied.clipboard);
    expect(pasted.ok).toBe(true);
    if (!pasted.ok) return;
    const http = pasted.document.nodes.find((node) => node.kind === "http")!;
    const decision = pasted.document.nodes.find(
      (node) => node.kind === "decision",
    )!;
    const update = pasted.document.nodes.find(
      (node) => node.kind === "update",
    )!;
    expect(decision.decisionConfig?.rules[0]?.left).toEqual({
      kind: "status_code",
      nodeId: http.id,
    });
    expect(update.variable?.source).toEqual({
      kind: "step",
      nodeId: http.id,
      path: "/body",
    });
    expect(http.id).not.toBe("http-1");
  });

  it("duplicates in one step and keeps original selection topology", () => {
    const document = sample();
    const before = document.nodes.length;
    const result = duplicateSelection(document, ["reference"]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.document.nodes).toHaveLength(before + 1);
    expect(result.selectedIds).toHaveLength(1);
    expect(result.document.nodes.some((node) => node.id === "reference")).toBe(
      true,
    );
  });

  it("blocks illegal pastes for limits and proof-only into graph.v1", () => {
    const graph: ProjectDocument = {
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
          id: "decision-1",
          kind: "decision",
          label: "Route",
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
          y: 320,
        },
      ],
      edges: [
        { id: "s-d", source: "start", target: "decision-1" },
        { id: "d-e", source: "decision-1", target: "end", label: "default" },
      ],
    };
    const timerClip: CanvasClipboard = {
      nodes: [
        {
          id: "timer-1",
          kind: "timer",
          label: "Wait",
          description: "",
          x: 300,
          y: 300,
          wait: { seconds: 30 },
        },
      ],
      edges: [],
    };
    expect(pasteProblem(graph, timerClip)).toMatch(/proof\.v1 only/i);
    expect(pasteClipboard(graph, timerClip).ok).toBe(false);

    const blobClip: CanvasClipboard = {
      nodes: [
        {
          id: "blob-get-1",
          kind: "blob_get",
          label: "Blob get",
          description: "",
          x: 300,
          y: 300,
          blobGet: {
            connectionId: "conn",
            connectionRevision: "rev-1",
            fixtureDigest:
              "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
            objectKey: "path/object",
            maxBytes: 1024,
            contentType: null,
          },
        },
      ],
      edges: [],
    };
    expect(pasteProblem(graph, blobClip)).toMatch(/Blob/i);
    expect(pasteClipboard(graph, blobClip).ok).toBe(false);

    const full: ProjectDocument = {
      nodes: Array.from({ length: 50 }, (_, index) => ({
        id: index === 0 ? "start" : index === 49 ? "end" : `approval-${index}`,
        kind:
          index === 0 ? "start" : index === 49 ? "end" : ("approval" as const),
        label: `N${index}`,
        description: "",
        x: 100,
        y: 100,
      })),
      edges: [],
    };
    const clip = copySelection(sample(), ["approval"]);
    expect(clip.ok).toBe(true);
    if (!clip.ok) return;
    expect(pasteClipboard(full, clip.clipboard).ok).toBe(false);
  });
});
