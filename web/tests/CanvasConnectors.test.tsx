import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import WorkflowCanvas from "../src/Canvas";
import type { ProjectDocument } from "../src/model";

function documentFixture(): ProjectDocument {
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
        label: "Approval A",
        description: "",
        x: 200,
        y: 220,
      },
      {
        id: "b",
        kind: "approval",
        label: "Approval B",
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
}

function stubWorld(element: HTMLElement) {
  element.getBoundingClientRect = () =>
    ({
      left: 0,
      top: 0,
      right: 1170,
      width: 1170,
      bottom: 824,
      height: 824,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    }) as DOMRect;
}

describe("Canvas connectors (TVD-31)", () => {
  it("exposes ports, auto-rewires near a valid neighbor, and deletes a redundant edge", async () => {
    const user = userEvent.setup();
    const graph = documentFixture();
    const onDocumentEdit = vi.fn();
    const onConnectError = vi.fn();
    const onSelectEdge = vi.fn();
    const { rerender } = render(
      <WorkflowCanvas
        document={graph}
        selectedId="a"
        onSelect={vi.fn()}
        onMove={vi.fn()}
        connectors={{
          selectedEdgeId: null,
          onSelectEdge,
          onDocumentEdit,
          onConnectError,
        }}
      />,
    );

    expect(
      screen.getByRole("button", { name: "Output port out on Start" }),
    ).toBeVisible();
    expect(
      screen.getByRole("button", {
        name: "Input port in on Approval B",
      }),
    ).toBeVisible();

    const outA = screen.getByRole("button", {
      name: "Output port out on Approval A",
    });
    stubWorld(outA.closest(".canvas-world") as HTMLElement);

    // Drag A→out near B's input; End stays reachable via b-end, so rewire ok.
    fireEvent.pointerDown(outA, { clientX: 200, clientY: 252, button: 0 });
    await waitFor(() => {
      expect(
        outA.closest(".canvas-world")?.querySelector(".canvas-connect-draft"),
      ).not.toBeNull();
    });
    fireEvent.pointerMove(window, { clientX: 420, clientY: 188 });
    fireEvent.pointerUp(window, { clientX: 420, clientY: 188 });
    await waitFor(() => expect(onDocumentEdit).toHaveBeenCalled());
    expect(onConnectError).not.toHaveBeenCalled();
    const rewired = onDocumentEdit.mock.calls.at(-1)?.[0] as ProjectDocument;
    expect(rewired.edges.find((edge) => edge.id === "a-end")?.target).toBe("b");

    onDocumentEdit.mockClear();
    rerender(
      <WorkflowCanvas
        document={graph}
        selectedId="a"
        onSelect={vi.fn()}
        onMove={vi.fn()}
        connectors={{
          selectedEdgeId: "b-end",
          onSelectEdge,
          onDocumentEdit,
          onConnectError,
        }}
      />,
    );
    await user.keyboard("{Delete}");
    expect(onDocumentEdit).toHaveBeenCalled();
    const edited = onDocumentEdit.mock.calls.at(-1)?.[0] as ProjectDocument;
    expect(edited.edges.map((edge) => edge.id)).toEqual(["start-a", "a-end"]);
  });

  it("marks the selected connector in the SVG layer", () => {
    const { container } = render(
      <WorkflowCanvas
        document={documentFixture()}
        selectedId="a"
        onSelect={vi.fn()}
        onMove={vi.fn()}
        connectors={{
          selectedEdgeId: "a-end",
          onSelectEdge: vi.fn(),
          onDocumentEdit: vi.fn(),
          onConnectError: vi.fn(),
        }}
      />,
    );
    expect(
      container.querySelector(
        '[data-edge-id="a-end"][data-edge-selected="true"]',
      ),
    ).not.toBeNull();
  });

  it("cancels quietly on Escape or off-target pointer-up", async () => {
    const onDocumentEdit = vi.fn();
    const onConnectError = vi.fn();
    render(
      <WorkflowCanvas
        document={documentFixture()}
        selectedId="a"
        onSelect={vi.fn()}
        onMove={vi.fn()}
        connectors={{
          selectedEdgeId: null,
          onSelectEdge: vi.fn(),
          onDocumentEdit,
          onConnectError,
        }}
      />,
    );

    const outA = screen.getByRole("button", {
      name: "Output port out on Approval A",
    });
    const world = outA.closest(".canvas-world") as HTMLElement;
    stubWorld(world);

    fireEvent.pointerDown(outA, { clientX: 200, clientY: 252, button: 0 });
    await waitFor(() => {
      expect(world.querySelector(".canvas-connect-draft")).not.toBeNull();
    });
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => {
      expect(world.querySelector(".canvas-connect-draft")).toBeNull();
    });
    expect(onDocumentEdit).not.toHaveBeenCalled();
    expect(onConnectError).not.toHaveBeenCalled();

    fireEvent.pointerDown(outA, { clientX: 200, clientY: 252, button: 0 });
    await waitFor(() => {
      expect(world.querySelector(".canvas-connect-draft")).not.toBeNull();
    });
    // Far from any input — silent cancel, not an error.
    fireEvent.pointerMove(window, { clientX: 20, clientY: 20 });
    fireEvent.pointerUp(window, { clientX: 20, clientY: 20 });
    await waitFor(() => {
      expect(world.querySelector(".canvas-connect-draft")).toBeNull();
    });
    expect(onDocumentEdit).not.toHaveBeenCalled();
    expect(onConnectError).not.toHaveBeenCalled();
  });
});
