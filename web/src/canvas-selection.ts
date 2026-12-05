/** Pure canvas selection/move helpers. No React — shared by Canvas and tests. */

import { LAYOUT_BOUNDS } from "./model";

export type Point = { x: number; y: number };
export type Rect = { x1: number; y1: number; x2: number; y2: number };

export function normalizeRect(a: Point, b: Point): Rect {
  return {
    x1: Math.min(a.x, b.x),
    y1: Math.min(a.y, b.y),
    x2: Math.max(a.x, b.x),
    y2: Math.max(a.y, b.y),
  };
}

/** Map a client point into unscaled canvas-world coordinates. */
export function clientToWorld(
  clientX: number,
  clientY: number,
  world: DOMRect,
  zoom: number,
): Point {
  const scale = zoom === 0 ? 1 : zoom;
  return {
    x: (clientX - world.left) / scale,
    y: (clientY - world.top) / scale,
  };
}

/** True when the node's axis-aligned hit box intersects the marquee. */
export function nodeIntersectsRect(
  node: { x: number; y: number },
  radius: number,
  rect: Rect,
): boolean {
  const left = node.x - radius;
  const right = node.x + radius;
  const top = node.y - radius;
  const bottom = node.y + radius;
  return !(
    right < rect.x1 ||
    left > rect.x2 ||
    bottom < rect.y1 ||
    top > rect.y2
  );
}

/**
 * Clamp a shared delta so every selected node stays inside layout bounds
 * while preserving relative spacing.
 */
export function clampGroupDelta(
  nodes: readonly { id: string; x: number; y: number }[],
  ids: readonly string[],
  dx: number,
  dy: number,
): { dx: number; dy: number } {
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return { dx: 0, dy: 0 };
  let outDx = dx;
  let outDy = dy;
  const idSet = new Set(ids);
  for (const node of nodes) {
    if (!idSet.has(node.id)) continue;
    const nx = Math.max(
      LAYOUT_BOUNDS.xMin,
      Math.min(LAYOUT_BOUNDS.xMax, node.x + dx),
    );
    const ny = Math.max(
      LAYOUT_BOUNDS.yMin,
      Math.min(LAYOUT_BOUNDS.yMax, node.y + dy),
    );
    outDx =
      dx >= 0 ? Math.min(outDx, nx - node.x) : Math.max(outDx, nx - node.x);
    outDy =
      dy >= 0 ? Math.min(outDy, ny - node.y) : Math.max(outDy, ny - node.y);
  }
  return { dx: outDx, dy: outDy };
}

export function uniqueIds(ids: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of ids) {
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

/** Drop missing ids and guarantee selectedId is present in selectedIds. */
export function repairSelectedIds(
  nodes: readonly { id: string }[],
  selectedId: string,
  selectedIds: readonly string[] | undefined,
): { selectedId: string; selectedIds: string[] } {
  const present = new Set(nodes.map((node) => node.id));
  const primary = present.has(selectedId)
    ? selectedId
    : (nodes.find((node) => node.id === "decision")?.id ?? nodes[0]?.id ?? "");
  const kept = uniqueIds(selectedIds ?? [primary]).filter((id) =>
    present.has(id),
  );
  const ids = kept.includes(primary)
    ? kept
    : primary
      ? [primary, ...kept]
      : kept;
  return {
    selectedId: primary,
    selectedIds: ids.length > 0 ? ids : primary ? [primary] : [],
  };
}
