import { describe, expect, it } from "vitest";
import {
  clampScroll,
  clampZoom,
  contentBounds,
  fitZoom,
  scrollFromMinimapPoint,
  scrollToCenterBounds,
  visibleWorldRect,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  ZOOM_MAX,
  ZOOM_MIN,
  zoomAfterWheel,
  zoomTowardCursor,
} from "./canvas-viewport";

describe("canvas-viewport", () => {
  it("clamps zoom and steps from wheel deltas", () => {
    expect(clampZoom(0)).toBe(ZOOM_MIN);
    expect(clampZoom(99)).toBe(ZOOM_MAX);
    expect(zoomAfterWheel(1, -100)).toBe(1.1);
    expect(zoomAfterWheel(1, 100)).toBe(0.9);
    expect(zoomAfterWheel(ZOOM_MIN, 50)).toBe(ZOOM_MIN);
  });

  it("computes content bounds with padding inside the world", () => {
    const bounds = contentBounds(
      [
        { x: 200, y: 100 },
        { x: 800, y: 500 },
      ],
      32,
    );
    expect(bounds.x).toBeLessThan(200);
    expect(bounds.y).toBeLessThan(100);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(WORLD_WIDTH);
    expect(bounds.y + bounds.height).toBeLessThanOrEqual(WORLD_HEIGHT);
    expect(contentBounds([]).width).toBe(WORLD_WIDTH);
  });

  it("fits content into the viewport without exceeding 100%", () => {
    expect(fitZoom({ width: 585, height: 412 })).toBe(0.5);
    expect(fitZoom({ width: 2000, height: 2000 })).toBe(1);
    const tight = fitZoom(
      { width: 200, height: 200 },
      { x: 0, y: 0, width: 400, height: 400 },
    );
    expect(tight).toBe(0.5);
  });

  it("keeps the cursor world point stable when zooming", () => {
    const next = zoomTowardCursor(
      0.5,
      1,
      { x: 100, y: 50 },
      { left: 50, top: 25 },
      { width: 400, height: 300 },
    );
    expect(next.zoom).toBe(1);
    const worldBeforeX = (50 + 100) / 0.5;
    const worldBeforeY = (25 + 50) / 0.5;
    expect((next.left + 100) / next.zoom).toBeCloseTo(worldBeforeX, 5);
    expect((next.top + 50) / next.zoom).toBeCloseTo(worldBeforeY, 5);
  });

  it("centers bounds and clamps scroll", () => {
    const scroll = scrollToCenterBounds(
      { width: 400, height: 300 },
      { x: 500, y: 400, width: 100, height: 100 },
      1,
    );
    expect(scroll.left).toBeGreaterThan(0);
    expect(scroll.top).toBeGreaterThan(0);
    const clamped = clampScroll(
      99999,
      99999,
      { width: 400, height: 300 },
      1,
    );
    expect(clamped.left).toBe(WORLD_WIDTH - 400);
    expect(clamped.top).toBe(WORLD_HEIGHT - 300);
  });

  it("maps minimap clicks and reports the visible world rect", () => {
    const scroll = scrollFromMinimapPoint(
      58,
      41,
      { width: 116, height: 82 },
      { width: 400, height: 300 },
      1,
    );
    expect(scroll.left).toBeGreaterThanOrEqual(0);
    const visible = visibleWorldRect(100, 50, { width: 200, height: 100 }, 0.5);
    expect(visible).toEqual({ x: 200, y: 100, width: 400, height: 200 });
  });
});
