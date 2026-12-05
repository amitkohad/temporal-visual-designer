/**
 * Pure pan / zoom / fit / minimap helpers (TVD-32).
 * No React — keeps align (TVD-30) and selection owners free of viewport math.
 */

export const WORLD_WIDTH = 1170;
export const WORLD_HEIGHT = 824;
export const ZOOM_MIN = 0.25;
export const ZOOM_MAX = 1.5;
export const ZOOM_STEP = 0.1;
/** Padding around node bounds when fitting content. */
export const FIT_PADDING = 48;

export type Bounds = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type ViewportSize = { width: number; height: number };

export function clampZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return 1;
  return Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, zoom));
}

export function roundZoom(zoom: number): number {
  return Math.round(clampZoom(zoom) * 100) / 100;
}

/** Axis-aligned content bounds from node centers (optional radius padding). */
export function contentBounds(
  nodes: readonly { x: number; y: number }[],
  radius = 40,
): Bounds {
  if (nodes.length === 0) {
    return { x: 0, y: 0, width: WORLD_WIDTH, height: WORLD_HEIGHT };
  }
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const node of nodes) {
    minX = Math.min(minX, node.x - radius);
    minY = Math.min(minY, node.y - radius);
    maxX = Math.max(maxX, node.x + radius);
    maxY = Math.max(maxY, node.y + radius);
  }
  minX = Math.max(0, minX - FIT_PADDING);
  minY = Math.max(0, minY - FIT_PADDING);
  maxX = Math.min(WORLD_WIDTH, maxX + FIT_PADDING);
  maxY = Math.min(WORLD_HEIGHT, maxY + FIT_PADDING);
  return {
    x: minX,
    y: minY,
    width: Math.max(1, maxX - minX),
    height: Math.max(1, maxY - minY),
  };
}

/** Zoom that fits `bounds` inside the viewport (capped to ZOOM_MAX). */
export function fitZoom(
  viewport: ViewportSize,
  bounds: Bounds = {
    x: 0,
    y: 0,
    width: WORLD_WIDTH,
    height: WORLD_HEIGHT,
  },
): number {
  if (viewport.width < 1 || viewport.height < 1) return 1;
  const scale = Math.min(
    viewport.width / bounds.width,
    viewport.height / bounds.height,
  );
  return clampZoom(Math.min(1, scale));
}

/**
 * Scroll offsets that center `bounds` in the viewport at `zoom`.
 * Scaled space size is WORLD_* * zoom.
 */
export function scrollToCenterBounds(
  viewport: ViewportSize,
  bounds: Bounds,
  zoom: number,
): { left: number; top: number } {
  const z = clampZoom(zoom);
  const centerX = (bounds.x + bounds.width / 2) * z;
  const centerY = (bounds.y + bounds.height / 2) * z;
  const maxLeft = Math.max(0, WORLD_WIDTH * z - viewport.width);
  const maxTop = Math.max(0, WORLD_HEIGHT * z - viewport.height);
  return {
    left: Math.max(0, Math.min(maxLeft, centerX - viewport.width / 2)),
    top: Math.max(0, Math.min(maxTop, centerY - viewport.height / 2)),
  };
}

/** Visible world rect given current scroll + zoom. */
export function visibleWorldRect(
  scrollLeft: number,
  scrollTop: number,
  viewport: ViewportSize,
  zoom: number,
): Bounds {
  const z = zoom === 0 ? 1 : clampZoom(zoom);
  return {
    x: scrollLeft / z,
    y: scrollTop / z,
    width: viewport.width / z,
    height: viewport.height / z,
  };
}

/**
 * Next zoom and scroll so the world point under the cursor stays fixed.
 * `cursor` is relative to the viewport element (client - rect.left/top).
 */
export function zoomTowardCursor(
  currentZoom: number,
  nextZoom: number,
  cursor: { x: number; y: number },
  scroll: { left: number; top: number },
  viewport: ViewportSize,
): { zoom: number; left: number; top: number } {
  const from = clampZoom(currentZoom);
  const to = clampZoom(nextZoom);
  if (from === to) {
    return { zoom: from, left: scroll.left, top: scroll.top };
  }
  const worldX = (scroll.left + cursor.x) / from;
  const worldY = (scroll.top + cursor.y) / from;
  const left = worldX * to - cursor.x;
  const top = worldY * to - cursor.y;
  const maxLeft = Math.max(0, WORLD_WIDTH * to - viewport.width);
  const maxTop = Math.max(0, WORLD_HEIGHT * to - viewport.height);
  return {
    zoom: to,
    left: Math.max(0, Math.min(maxLeft, left)),
    top: Math.max(0, Math.min(maxTop, top)),
  };
}

/** Wheel delta → zoom factor step (negative deltaY zooms in). */
export function zoomAfterWheel(zoom: number, deltaY: number): number {
  const direction = deltaY > 0 ? -1 : deltaY < 0 ? 1 : 0;
  return roundZoom(zoom + direction * ZOOM_STEP);
}

/**
 * Map a minimap click (in minimap local coords) to scroll that centers that
 * world point in the main viewport.
 */
export function scrollFromMinimapPoint(
  minimapX: number,
  minimapY: number,
  minimapSize: ViewportSize,
  viewport: ViewportSize,
  zoom: number,
): { left: number; top: number } {
  const worldX = (minimapX / Math.max(1, minimapSize.width)) * WORLD_WIDTH;
  const worldY = (minimapY / Math.max(1, minimapSize.height)) * WORLD_HEIGHT;
  return scrollToCenterBounds(
    viewport,
    { x: worldX, y: worldY, width: 0, height: 0 },
    zoom,
  );
}

export function clampScroll(
  left: number,
  top: number,
  viewport: ViewportSize,
  zoom: number,
): { left: number; top: number } {
  const z = clampZoom(zoom);
  const maxLeft = Math.max(0, WORLD_WIDTH * z - viewport.width);
  const maxTop = Math.max(0, WORLD_HEIGHT * z - viewport.height);
  return {
    left: Math.max(0, Math.min(maxLeft, left)),
    top: Math.max(0, Math.min(maxTop, top)),
  };
}
