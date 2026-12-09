/**
 * Align / distribute / snap helpers for multi-selection (TVD-30).
 * Pure geometry — no React. Positions are node centers (Designer canvas).
 */

import { LAYOUT_BOUNDS } from "./model";

export type AlignableNode = {
  id: string;
  x: number;
  y: number;
  /** Half-width/height used for edge align; defaults to 32. */
  radius?: number;
};

/** Match Canvas.tsx node hit radii so edge align tracks visible bounds. */
export function radiusForVisualKind(kind: string): number {
  if (kind === "decision") return 44;
  if (kind === "start" || kind === "end") return 28;
  return 32;
}

export function toAlignableNodes(
  nodes: readonly { id: string; x: number; y: number; kind: string }[],
): AlignableNode[] {
  return nodes.map((node) => ({
    id: node.id,
    x: node.x,
    y: node.y,
    radius: radiusForVisualKind(node.kind),
  }));
}

export type AlignCommand =
  | "left"
  | "center"
  | "right"
  | "top"
  | "middle"
  | "bottom";

export type DistributeCommand = "horizontal" | "vertical";

export type NodePlacement = { id: string; x: number; y: number };

/** Matches the dotted canvas grid spacing. */
export const CANVAS_GRID_SIZE = 24;

function radiusOf(node: AlignableNode): number {
  return typeof node.radius === "number" && Number.isFinite(node.radius)
    ? Math.max(0, node.radius)
    : 32;
}

function clampCenter(x: number, y: number): { x: number; y: number } {
  return {
    x: Math.max(LAYOUT_BOUNDS.xMin, Math.min(LAYOUT_BOUNDS.xMax, x)),
    y: Math.max(LAYOUT_BOUNDS.yMin, Math.min(LAYOUT_BOUNDS.yMax, y)),
  };
}

function selectedNodes(
  nodes: readonly AlignableNode[],
  ids: readonly string[],
): AlignableNode[] {
  const want = new Set(ids);
  return nodes.filter((node) => want.has(node.id));
}

function unchanged(
  before: readonly AlignableNode[],
  after: readonly NodePlacement[],
): boolean {
  if (after.length === 0) return true;
  const byId = new Map(before.map((node) => [node.id, node]));
  return after.every((place) => {
    const node = byId.get(place.id);
    return node !== undefined && node.x === place.x && node.y === place.y;
  });
}

/**
 * Align selected nodes to the selection bounding box (edge-aware via radius).
 * Requires at least two selected nodes. Returns null when nothing would change.
 */
export function alignNodes(
  nodes: readonly AlignableNode[],
  ids: readonly string[],
  command: AlignCommand,
): NodePlacement[] | null {
  const picked = selectedNodes(nodes, ids);
  if (picked.length < 2) return null;

  const lefts = picked.map((node) => node.x - radiusOf(node));
  const rights = picked.map((node) => node.x + radiusOf(node));
  const tops = picked.map((node) => node.y - radiusOf(node));
  const bottoms = picked.map((node) => node.y + radiusOf(node));
  const minLeft = Math.min(...lefts);
  const maxRight = Math.max(...rights);
  const minTop = Math.min(...tops);
  const maxBottom = Math.max(...bottoms);
  const centerX = (minLeft + maxRight) / 2;
  const centerY = (minTop + maxBottom) / 2;

  const next: NodePlacement[] = picked.map((node) => {
    const r = radiusOf(node);
    let x = node.x;
    let y = node.y;
    switch (command) {
      case "left":
        x = minLeft + r;
        break;
      case "center":
        x = centerX;
        break;
      case "right":
        x = maxRight - r;
        break;
      case "top":
        y = minTop + r;
        break;
      case "middle":
        y = centerY;
        break;
      case "bottom":
        y = maxBottom - r;
        break;
    }
    const clamped = clampCenter(x, y);
    return { id: node.id, x: clamped.x, y: clamped.y };
  });

  return unchanged(picked, next) ? null : next;
}

/**
 * Evenly distribute selected nodes between the extremes along an axis.
 * Requires at least three selected nodes. Extremes stay put (then clamped).
 */
export function distributeNodes(
  nodes: readonly AlignableNode[],
  ids: readonly string[],
  command: DistributeCommand,
): NodePlacement[] | null {
  const picked = selectedNodes(nodes, ids);
  if (picked.length < 3) return null;

  const axis = command === "horizontal" ? "x" : "y";
  const ordered = [...picked].sort(
    (a, b) => a[axis] - b[axis] || a.id.localeCompare(b.id),
  );
  const first = ordered[0]!;
  const last = ordered[ordered.length - 1]!;
  const span = last[axis] - first[axis];
  if (span === 0) return null;

  const step = span / (ordered.length - 1);
  const next: NodePlacement[] = ordered.map((node, index) => {
    const x = axis === "x" ? first.x + step * index : node.x;
    const y = axis === "y" ? first.y + step * index : node.y;
    const clamped = clampCenter(x, y);
    return { id: node.id, x: clamped.x, y: clamped.y };
  });

  return unchanged(picked, next) ? null : next;
}

/** Snap selected node centers to the nearest grid intersection. */
export function snapNodesToGrid(
  nodes: readonly AlignableNode[],
  ids: readonly string[],
  gridSize: number = CANVAS_GRID_SIZE,
): NodePlacement[] | null {
  if (!Number.isFinite(gridSize) || gridSize <= 0) return null;
  const picked = selectedNodes(nodes, ids);
  if (picked.length < 1) return null;

  const next: NodePlacement[] = picked.map((node) => {
    const x = Math.round(node.x / gridSize) * gridSize;
    const y = Math.round(node.y / gridSize) * gridSize;
    const clamped = clampCenter(x, y);
    return { id: node.id, x: clamped.x, y: clamped.y };
  });

  return unchanged(picked, next) ? null : next;
}

/** Apply absolute placements onto a document (immutable). */
export function applyNodePlacements<
  T extends { id: string; x: number; y: number },
>(nodes: readonly T[], placements: readonly NodePlacement[]): T[] {
  if (placements.length === 0) return [...nodes];
  const byId = new Map(placements.map((place) => [place.id, place]));
  return nodes.map((node) => {
    const place = byId.get(node.id);
    if (!place) return node;
    if (node.x === place.x && node.y === place.y) return node;
    return { ...node, x: place.x, y: place.y };
  });
}
