import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import WorkflowCanvas from "../src/Canvas";
import { autoLayoutDocument } from "../src/canvas-auto-layout";
import { editorReducer, type ProjectDocument } from "../src/model";

function scrambledLinear(): ProjectDocument {
  return {
    nodes: [
      {
        id: "start",
        kind: "start",
        label: "Start",
        description: "",
        x: 900,
        y: 40,
      },
      {
        id: "a",
        kind: "approval",
        label: "A",
        description: "",
        x: 100,
        y: 700,
      },
      {
        id: "end",
        kind: "end",
        label: "End",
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
}

describe("Canvas auto layout (TVD-33)", () => {
  it("shows Auto layout when onAutoLayout is provided and invokes it", async () => {
    const user = userEvent.setup();
    const onAutoLayout = vi.fn();
    render(
      <WorkflowCanvas
        document={scrambledLinear()}
        selectedId="a"
        onSelect={vi.fn()}
        onMove={vi.fn()}
        onAutoLayout={onAutoLayout}
      />,
    );
    const button = screen.getByRole("button", { name: "Auto layout workflow" });
    expect(button).toBeVisible();
    await user.click(button);
    expect(onAutoLayout).toHaveBeenCalledTimes(1);
  });

  it("hides Auto layout when the callback is omitted", () => {
    render(
      <WorkflowCanvas
        document={scrambledLinear()}
        selectedId="a"
        onSelect={vi.fn()}
        onMove={vi.fn()}
      />,
    );
    expect(
      screen.queryByRole("button", { name: "Auto layout workflow" }),
    ).toBeNull();
  });

  it("applies through editor replace so Undo restores prior positions", () => {
    const before = scrambledLinear();
    let state = {
      document: before,
      past: [] as ProjectDocument[],
      future: [] as ProjectDocument[],
      selectedId: "a",
      selectedIds: ["a"],
    };
    const laidOut = autoLayoutDocument(before);
    expect(laidOut).not.toBe(before);
    state = editorReducer(state, {
      type: "replace",
      document: laidOut,
      selectedId: "a",
    });
    expect(state.document.nodes.map((node) => node.y)).not.toEqual(
      before.nodes.map((node) => node.y),
    );
    state = editorReducer(state, { type: "undo" });
    expect(state.document).toEqual(before);
  });
});
