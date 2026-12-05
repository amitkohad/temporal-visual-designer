import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import WorkflowCanvas from "../src/Canvas";
import type { ProjectDocument } from "../src/model";
import { ZOOM_STEP } from "../src/canvas-viewport";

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
}

describe("Canvas pan / zoom / minimap (TVD-32)", () => {
  it("exposes zoom controls, fit, and an interactive minimap viewport", async () => {
    const user = userEvent.setup();
    render(
      <WorkflowCanvas
        document={documentFixture()}
        selectedId="a"
        onSelect={vi.fn()}
        onMove={vi.fn()}
      />,
    );

    const viewport = screen.getByTestId("canvas-viewport");
    expect(viewport).toHaveAttribute("data-canvas-zoom");
    expect(screen.getByRole("button", { name: "Zoom in" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Fit workflow" })).toBeVisible();
    expect(screen.getByTestId("canvas-minimap")).toBeVisible();
    expect(screen.getByTestId("canvas-minimap-viewport")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Pan canvas using minimap" }),
    ).toBeVisible();

    const before = Number(viewport.getAttribute("data-canvas-zoom"));
    await user.click(screen.getByRole("button", { name: "Zoom in" }));
    await waitFor(() => {
      const after = Number(
        screen.getByTestId("canvas-viewport").getAttribute("data-canvas-zoom"),
      );
      expect(after).toBeCloseTo(Math.min(1.5, before + ZOOM_STEP), 5);
    });
  });

  it("enters space-pan mode and pans with middle-mouse drag", () => {
    render(
      <WorkflowCanvas
        document={documentFixture()}
        selectedId="a"
        onSelect={vi.fn()}
        onMove={vi.fn()}
      />,
    );
    const viewport = screen.getByTestId("canvas-viewport");
    Object.defineProperty(viewport, "clientWidth", { value: 400 });
    Object.defineProperty(viewport, "clientHeight", { value: 300 });
    viewport.scrollTo = vi.fn();

    fireEvent.keyDown(window, { key: " ", code: "Space" });
    expect(viewport).toHaveAttribute("data-space-pan", "true");

    const world = viewport.querySelector(".canvas-world") as HTMLElement;
    fireEvent.pointerDown(world, {
      button: 1,
      pointerId: 7,
      clientX: 100,
      clientY: 100,
    });
    expect(viewport).toHaveAttribute("data-panning", "true");
    fireEvent.pointerMove(world, {
      pointerId: 7,
      clientX: 80,
      clientY: 70,
    });
    expect(viewport.scrollTo).toHaveBeenCalled();
    fireEvent.pointerUp(world, { pointerId: 7, button: 1 });
    expect(viewport).not.toHaveAttribute("data-panning");

    fireEvent.keyUp(window, { key: " ", code: "Space" });
    expect(viewport).not.toHaveAttribute("data-space-pan");
  });

  it("zooms with the wheel toward the cursor", async () => {
    render(
      <WorkflowCanvas
        document={documentFixture()}
        selectedId="a"
        onSelect={vi.fn()}
        onMove={vi.fn()}
      />,
    );
    const viewport = screen.getByTestId("canvas-viewport");
    Object.defineProperty(viewport, "clientWidth", { value: 400 });
    Object.defineProperty(viewport, "clientHeight", { value: 300 });
    viewport.getBoundingClientRect = () =>
      ({
        left: 0,
        top: 0,
        right: 400,
        bottom: 300,
        width: 400,
        height: 300,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }) as DOMRect;
    viewport.scrollTo = vi.fn();

    const before = Number(viewport.getAttribute("data-canvas-zoom"));
    fireEvent.wheel(viewport, { deltaY: -120, clientX: 40, clientY: 30 });
    await waitFor(() => {
      const after = Number(
        screen.getByTestId("canvas-viewport").getAttribute("data-canvas-zoom"),
      );
      expect(after).toBeGreaterThan(before);
    });
  });
});
