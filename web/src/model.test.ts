import { describe, expect, it } from "vitest";
import { deleteConnector, rewireEdge } from "./canvas-connect";
import {
  editorReducer,
  initialState,
  type DesignerDocument,
  type EditorAction,
  type EditorState,
} from "./model";
import { deleteDesignerStep } from "./workflow-edit";

function freeze(state: EditorState): EditorState {
  for (const node of state.document.nodes) Object.freeze(node);
  for (const edge of state.document.edges) Object.freeze(edge);
  Object.freeze(state.document.nodes);
  Object.freeze(state.document.edges);
  Object.freeze(state.document);
  Object.freeze(state.past);
  Object.freeze(state.future);
  Object.freeze(state.selectedIds);
  return Object.freeze(state);
}

describe("local designer document", () => {
  it("returns independent fresh samples with explicit alternative paths and convergence", () => {
    const first = initialState();
    const second = initialState();
    expect(first).toEqual(second);
    expect(first).not.toBe(second);
    expect(first.document.nodes).toHaveLength(7);
    expect(first.selectedId).toBe("decision");
    expect(
      first.document.edges.filter((edge) => edge.source === "decision"),
    ).toEqual([
      {
        id: "decision-approved",
        source: "decision",
        target: "reference",
        label: "Approved",
      },
      {
        id: "decision-rejected",
        source: "decision",
        target: "status",
        label: "Rejected",
      },
    ]);
    expect(
      first.document.edges.filter((edge) => edge.target === "end"),
    ).toHaveLength(2);
    first.document.nodes[0].label = "Changed";
    first.document.edges[0].target = "Changed";
    expect(second.document.nodes[0].label).toBe("Start");
    expect(second.document.edges[0].target).toBe("approval");
  });

  it("changes selection without creating or discarding edit history", () => {
    const edited = editorReducer(initialState(), {
      type: "rename",
      id: "approval",
      label: "Review request",
    });
    const undone = editorReducer(edited, { type: "undo" });
    const selected = editorReducer(freeze(undone), {
      type: "select",
      id: "approval",
    });
    expect(selected.selectedId).toBe("approval");
    expect(selected.selectedIds).toEqual(["approval"]);
    expect(selected.document).toBe(undone.document);
    expect(selected.past).toBe(undone.past);
    expect(selected.future).toBe(undone.future);
    expect(editorReducer(selected, { type: "select", id: "approval" })).toBe(
      selected,
    );
  });

  it("toggles and marquees multi-selection without history entries", () => {
    const base = freeze(initialState());
    const toggled = editorReducer(base, {
      type: "toggleSelect",
      id: "approval",
    });
    expect(toggled.selectedId).toBe("approval");
    expect(toggled.selectedIds).toEqual(["decision", "approval"]);
    expect(toggled.document).toBe(base.document);
    expect(toggled.past).toBe(base.past);
    const many = editorReducer(freeze(toggled), {
      type: "selectMany",
      ids: ["reference", "status"],
      primary: "status",
    });
    expect(many.selectedId).toBe("status");
    expect(many.selectedIds).toEqual(["reference", "status"]);
    const cleared = editorReducer(freeze(many), {
      type: "selectMany",
      ids: [],
    });
    expect(cleared.selectedId).toBe("status");
    expect(cleared.selectedIds).toEqual(["status"]);
    const alone = editorReducer(freeze(cleared), {
      type: "toggleSelect",
      id: "status",
    });
    expect(alone).toBe(cleared);
  });

  it("moves many nodes atomically while preserving relative spacing and edges", () => {
    const original = freeze(initialState());
    const selected = editorReducer(original, {
      type: "selectMany",
      ids: ["approval", "decision"],
      primary: "decision",
    });
    const moved = editorReducer(freeze(selected), {
      type: "moveMany",
      ids: ["approval", "decision"],
      dx: 40,
      dy: -20,
    });
    expect(
      moved.document.nodes.find((node) => node.id === "approval"),
    ).toMatchObject({ x: 610, y: 188 });
    expect(
      moved.document.nodes.find((node) => node.id === "decision"),
    ).toMatchObject({ x: 610, y: 343 });
    expect(moved.document.edges).toBe(original.document.edges);
    expect(moved.past).toHaveLength(1);
    expect(moved.selectedIds).toEqual(["approval", "decision"]);
    expect(moved.selectedId).toBe("decision");
    const blocked = editorReducer(freeze(moved), {
      type: "moveMany",
      ids: ["approval", "decision"],
      dx: -9999,
      dy: 0,
    });
    const approvalX = blocked.document.nodes.find(
      (node) => node.id === "approval",
    )!.x;
    const decisionX = blocked.document.nodes.find(
      (node) => node.id === "decision",
    )!.x;
    expect(decisionX - approvalX).toBe(0);
    expect(approvalX).toBe(80);
  });

  it("syncs selection to the moved set when drag moves a subset", () => {
    const multi = editorReducer(freeze(initialState()), {
      type: "selectMany",
      ids: ["approval", "decision", "reference"],
      primary: "decision",
    });
    const moved = editorReducer(freeze(multi), {
      type: "moveMany",
      ids: ["reference"],
      dx: 20,
      dy: 0,
    });
    expect(moved.selectedId).toBe("reference");
    expect(moved.selectedIds).toEqual(["reference"]);
  });

  it("resets multi-select on document replace", () => {
    const multi = editorReducer(freeze(initialState()), {
      type: "selectMany",
      ids: ["approval", "decision"],
      primary: "decision",
    });
    const replaced = editorReducer(freeze(multi), {
      type: "replace",
      document: multi.document,
      selectedId: "approval",
    });
    expect(replaced.selectedId).toBe("approval");
    expect(replaced.selectedIds).toEqual(["approval"]);
    expect(replaced.document).toBe(multi.document);
  });

  it("renames and describes immutably, retaining graph semantics and bounded plain text", () => {
    const original = freeze(initialState());
    const edited = editorReducer(original, {
      type: "rename",
      id: "decision",
      label: "  <img src=x onerror=alert(1)>  ",
    });
    expect(
      edited.document.nodes.find((node) => node.id === "decision")?.label,
    ).toBe("<img src=x onerror=alert(1)>");
    expect(edited.document.edges).toBe(original.document.edges);
    expect(
      original.document.nodes.find((node) => node.id === "decision")?.label,
    ).toBe("Approval outcome");
    const described = editorReducer(freeze(edited), {
      type: "describe",
      id: "decision",
      description: "🙂 Business text\nSecond line",
    });
    expect(
      described.document.nodes.find((node) => node.id === "decision")
        ?.description,
    ).toBe("🙂 Business text\nSecond line");
    expect(described.past).toEqual([original.document, edited.document]);
  });

  it("accepts text limits inclusively", () => {
    const source = initialState();
    const renamed = editorReducer(source, {
      type: "rename",
      id: "decision",
      label: "x".repeat(80),
    });
    const described = editorReducer(source, {
      type: "describe",
      id: "decision",
      description: "x".repeat(240),
    });
    expect(renamed).not.toBe(source);
    expect(described).not.toBe(source);
  });

  it("applies name and description as one atomic undoable edit", () => {
    const state = freeze(initialState());
    const edited = editorReducer(state, {
      type: "edit",
      id: "approval",
      label: "  Procurement review  ",
      description: "All purchasing managers",
    });
    expect(
      edited.document.nodes.find((node) => node.id === "approval"),
    ).toEqual({
      ...state.document.nodes.find((node) => node.id === "approval"),
      label: "Procurement review",
      description: "All purchasing managers",
    });
    expect(edited.past).toEqual([state.document]);
    expect(edited.document.edges).toBe(state.document.edges);
    const undone = editorReducer(freeze(edited), { type: "undo" });
    expect(undone.document).toBe(state.document);
    const redone = editorReducer(freeze(undone), { type: "redo" });
    expect(redone.document).toBe(edited.document);
    expect(
      editorReducer(edited, {
        type: "edit",
        id: "approval",
        label: "Procurement review",
        description: "All purchasing managers",
      }),
    ).toBe(edited);
  });

  it.each([
    { label: " ", description: "Valid new description" },
    { label: "x".repeat(81), description: "Valid new description" },
    { label: "Valid new name", description: "x".repeat(241) },
    { label: null, description: "Valid new description" },
    { label: "Valid new name", description: 3 },
  ])(
    "rejects an invalid atomic edit without partially applying valid fields %#",
    (changes) => {
      const state = freeze(initialState());
      expect(
        editorReducer(state, {
          type: "edit",
          id: "approval",
          ...changes,
        } as EditorAction),
      ).toBe(state);
    },
  );

  it("replaces the document for connector edits while preserving undo", () => {
    const original = freeze(initialState());
    const next = {
      nodes: original.document.nodes,
      edges: original.document.edges.map((edge) =>
        edge.id === "decision-approved"
          ? { ...edge, target: "status" }
          : edge,
      ),
    };
    const replaced = editorReducer(original, {
      type: "replace",
      document: next,
      selectedId: "decision",
    });
    expect(
      replaced.document.edges.find((edge) => edge.id === "decision-approved")
        ?.target,
    ).toBe("status");
    expect(replaced.past).toHaveLength(1);
    const undone = editorReducer(replaced, { type: "undo" });
    expect(
      undone.document.edges.find((edge) => edge.id === "decision-approved")
        ?.target,
    ).toBe("reference");
  });

  it("moves a node within bounds without changing its identity or edges", () => {
    const original = freeze(initialState());
    const moved = editorReducer(original, {
      type: "move",
      id: "approval",
      dx: -9999,
      dy: 9999,
    });
    expect(moved.document.nodes.find((node) => node.id === "approval")).toEqual(
      {
        ...original.document.nodes.find((node) => node.id === "approval"),
        x: 80,
        y: 740,
      },
    );
    expect(moved.document.edges).toBe(original.document.edges);
    const boundary = editorReducer(moved, {
      type: "move",
      id: "approval",
      dx: 9999,
      dy: -9999,
    });
    expect(
      boundary.document.nodes.find((node) => node.id === "approval")?.x,
    ).toBe(1090);
    expect(
      boundary.document.nodes.find((node) => node.id === "approval")?.y,
    ).toBe(40);
    expect(
      editorReducer(boundary, {
        type: "move",
        id: "approval",
        dx: 10,
        dy: -10,
      }),
    ).toBe(boundary);
  });

  it.each(["approval", "timer"] as const)(
    "inserts a %s on one path, preserving all other paths",
    (kind) => {
      const original = freeze(initialState());
      const inserted = editorReducer(original, {
        type: "insert",
        kind,
        afterId: "reference",
      });
      const id = `${kind}-1`;
      expect(inserted.selectedId).toBe(id);
      expect(inserted.document.nodes).toHaveLength(8);
      expect(
        inserted.document.nodes.find((node) => node.id === id),
      ).toMatchObject({ kind, x: 408, y: 459 });
      expect(
        inserted.document.edges.find(
          (edge) => edge.id === "reference-subworkflow",
        ),
      ).toEqual({
        id: "reference-subworkflow",
        source: "reference",
        target: id,
      });
      expect(
        inserted.document.edges.find((edge) => edge.id === `${id}-next`),
      ).toEqual({
        id: `${id}-next`,
        source: id,
        target: "subworkflow",
      });
      for (const edge of original.document.edges.filter(
        (edge) => edge.source !== "reference",
      )) {
        expect(
          inserted.document.edges.find((item) => item.id === edge.id),
        ).toEqual(edge);
      }
      expect(inserted.past).toEqual([original.document]);
      expect(original.document.nodes).toHaveLength(7);
    },
  );

  it("preserves a labeled single outgoing edge when inserting", () => {
    const state = initialState();
    state.document.edges = state.document.edges.map((edge) =>
      edge.source === "start" ? { ...edge, label: "Request submitted" } : edge,
    );
    const edited = editorReducer(freeze(state), {
      type: "insert",
      kind: "timer",
      afterId: "start",
    });
    expect(
      edited.document.edges.find((edge) => edge.id === "start-approval"),
    ).toEqual({
      id: "start-approval",
      source: "start",
      target: "timer-1",
      label: "Request submitted",
    });
    expect(
      edited.document.edges.find((edge) => edge.source === "timer-1")?.label,
    ).toBeUndefined();
  });

  it("uses unique insertion identities and stops at the node limit", () => {
    let state = initialState();
    for (let i = 1; i <= 43; i += 1) {
      state = editorReducer(state, {
        type: "insert",
        kind: "timer",
        afterId: "start",
      });
      expect(state.selectedId).toBe(`timer-${i}`);
    }
    expect(state.document.nodes).toHaveLength(50);
    expect(new Set(state.document.nodes.map((node) => node.id)).size).toBe(50);
    expect(new Set(state.document.edges.map((edge) => edge.id)).size).toBe(
      state.document.edges.length,
    );
    expect(
      editorReducer(state, {
        type: "insert",
        kind: "approval",
        afterId: "start",
      }),
    ).toBe(state);
  });

  it("undoes and redoes exact document snapshots, repairing selection after insertion disappears", () => {
    const initial = freeze(initialState());
    const inserted = editorReducer(initial, {
      type: "insert",
      kind: "approval",
      afterId: "start",
    });
    const renamed = editorReducer(freeze(inserted), {
      type: "rename",
      id: "approval-1",
      label: "New review",
    });
    const firstUndo = editorReducer(freeze(renamed), { type: "undo" });
    const secondUndo = editorReducer(freeze(firstUndo), { type: "undo" });
    expect(firstUndo.document).toBe(inserted.document);
    expect(secondUndo.document).toBe(initial.document);
    expect(secondUndo.selectedId).toBe("decision");
    const firstRedo = editorReducer(freeze(secondUndo), { type: "redo" });
    const secondRedo = editorReducer(freeze(firstRedo), { type: "redo" });
    expect(firstRedo.document).toBe(inserted.document);
    expect(secondRedo.document).toBe(renamed.document);
    expect(secondRedo.future).toEqual([]);
    expect(editorReducer(secondRedo, { type: "redo" })).toBe(secondRedo);
    expect(editorReducer(initial, { type: "undo" })).toBe(initial);
  });

  it("undoes move and moveMany as single history steps", () => {
    const initial = freeze(initialState());
    const moved = editorReducer(initial, {
      type: "move",
      id: "approval",
      dx: 40,
      dy: -20,
    });
    expect(moved.past).toHaveLength(1);
    const undoneMove = editorReducer(freeze(moved), { type: "undo" });
    expect(undoneMove.document).toBe(initial.document);
    const multi = editorReducer(initial, {
      type: "selectMany",
      ids: ["approval", "decision"],
      primary: "approval",
    });
    const movedMany = editorReducer(freeze(multi), {
      type: "moveMany",
      ids: ["approval", "decision"],
      dx: 30,
      dy: 10,
    });
    expect(movedMany.past).toHaveLength(1);
    const undoneMany = editorReducer(freeze(movedMany), { type: "undo" });
    expect(undoneMany.document).toBe(multi.document);
  });

  it("undoes placeMany as one absolute layout step", () => {
    const initial = freeze(initialState());
    const placed = editorReducer(initial, {
      type: "placeMany",
      positions: [
        { id: "approval", x: 200, y: 200 },
        { id: "decision", x: 200, y: 360 },
      ],
    });
    expect(placed.past).toHaveLength(1);
    expect(
      placed.document.nodes.find((node) => node.id === "approval"),
    ).toMatchObject({ x: 200, y: 200 });
    const undone = editorReducer(freeze(placed), { type: "undo" });
    expect(undone.document).toBe(initial.document);
    const redone = editorReducer(freeze(undone), { type: "redo" });
    expect(redone.document).toBe(placed.document);
  });

  it("undoes connect/rewire, disconnect, and delete through replace", () => {
    const graph: DesignerDocument = {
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
          id: "b",
          kind: "approval",
          label: "B",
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
        { id: "b-end", source: "b", target: "end" },
      ],
    };
    const initial: EditorState = {
      document: graph,
      past: [],
      future: [],
      selectedId: "a",
      selectedIds: ["a"],
    };
    const disconnected = deleteConnector(graph, "b-end");
    expect(disconnected.ok).toBe(true);
    if (!disconnected.ok) return;
    const afterDisconnect = editorReducer(freeze(initial), {
      type: "replace",
      document: disconnected.document,
      selectedId: disconnected.selectedId,
    });
    expect(afterDisconnect.past).toHaveLength(1);
    expect(
      afterDisconnect.document.edges.some((edge) => edge.id === "b-end"),
    ).toBe(false);
    const undoDisconnect = editorReducer(freeze(afterDisconnect), {
      type: "undo",
    });
    expect(undoDisconnect.document).toBe(initial.document);

    const rewired = rewireEdge(graph, "a-end", "target", "b", "in");
    expect(rewired.ok).toBe(true);
    if (!rewired.ok) return;
    const afterConnect = editorReducer(freeze(initial), {
      type: "replace",
      document: rewired.document,
      selectedId: rewired.selectedId,
    });
    expect(afterConnect.past).toHaveLength(1);
    expect(
      afterConnect.document.edges.find((edge) => edge.id === "a-end")?.target,
    ).toBe("b");
    const undoConnect = editorReducer(freeze(afterConnect), { type: "undo" });
    expect(undoConnect.document).toBe(initial.document);

    const sample = freeze(initialState());
    const deleted = deleteDesignerStep(sample.document, "status");
    expect(deleted).not.toBeNull();
    const afterDelete = editorReducer(sample, {
      type: "replace",
      document: deleted!,
      selectedId: "reference",
    });
    expect(
      afterDelete.document.nodes.some((node) => node.id === "status"),
    ).toBe(false);
    const undoDelete = editorReducer(freeze(afterDelete), { type: "undo" });
    expect(undoDelete.document).toBe(sample.document);
  });

  it("clears the redo branch only after an effective edit and bounds history", () => {
    let state = initialState();
    for (let i = 0; i < 60; i += 1)
      state = editorReducer(state, {
        type: "rename",
        id: "start",
        label: `Start ${i}`,
      });
    expect(state.past).toHaveLength(50);
    state = editorReducer(state, { type: "undo" });
    expect(state.future).toHaveLength(1);
    const current = state.document.nodes.find(
      (node) => node.id === "start",
    )!.label;
    expect(
      editorReducer(state, { type: "rename", id: "start", label: current }),
    ).toBe(state);
    const edited = editorReducer(state, {
      type: "describe",
      id: "start",
      description: "New branch",
    });
    expect(edited.future).toEqual([]);
    for (let i = 0; i < 100; i += 1)
      state = editorReducer(state, { type: "undo" });
    expect(state.past).toHaveLength(0);
    expect(state.future).toHaveLength(50);
  });

  it.each([
    null,
    undefined,
    true,
    1,
    "undo",
    [],
    {},
    { type: "unknown" },
    { type: "select", id: "missing" },
    { type: "rename", id: "missing", label: "a" },
    { type: "rename", id: "start", label: "" },
    { type: "rename", id: "start", label: "   " },
    { type: "rename", id: "start", label: "x".repeat(81) },
    { type: "rename", id: "start", label: 4 },
    { type: "describe", id: "start", description: "x".repeat(241) },
    { type: "describe", id: "start", description: null },
    { type: "move", id: "start", dx: NaN, dy: 1 },
    { type: "move", id: "start", dx: 1, dy: Infinity },
    { type: "move", id: "start", dx: "1", dy: 0 },
    { type: "move", id: "start", dx: 0, dy: 0 },
    { type: "moveMany", ids: ["start"], dx: NaN, dy: 1 },
    { type: "moveMany", ids: [], dx: 1, dy: 1 },
    { type: "moveMany", ids: ["missing"], dx: 1, dy: 1 },
    { type: "placeMany", positions: [] },
    { type: "placeMany", positions: [{ id: "missing", x: 1, y: 1 }] },
    { type: "placeMany", positions: [{ id: "start", x: NaN, y: 1 }] },
    { type: "toggleSelect", id: "missing" },
    { type: "selectMany", ids: ["missing"] },
    { type: "insert", kind: "decision", afterId: "start" },
    { type: "insert", kind: "timer", afterId: "decision" },
    { type: "insert", kind: "timer", afterId: "end" },
    { type: "insert", kind: "timer", afterId: "missing" },
    { type: "insert", kind: "timer" },
  ])(
    "rejects malformed or unsupported action %# without editing or history",
    (action) => {
      const state = freeze(initialState());
      expect(editorReducer(state, action as EditorAction)).toBe(state);
    },
  );
});
