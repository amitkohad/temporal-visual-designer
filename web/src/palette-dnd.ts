/**
 * Activity palette → canvas drag/drop (TVD-28).
 * Pure helpers for ghost sessions: resolve insert/configure targets under a
 * pointer, evaluate valid/invalid drops, and place the inserted node at the
 * drop point. Pointer session UI lives in PaletteDragLayer; click-to-insert
 * remains the accessible fallback on ActivityPalette cards.
 */

import {
  DESIGNER_PALETTE_ENTRIES,
  type DesignerPaletteEntry,
  type DesignerPaletteKind,
} from "./activity-palette";
import type { ProjectDocument, ProjectNode } from "./model";
import { canInsertAfter } from "./workflow-edit";
import { parallelScope } from "./workflow-edit-graph";

/** Movement (px) before a palette pointer gesture becomes a drag. */
export const PALETTE_DRAG_THRESHOLD_PX = 6;

/** Prefer a node whose center is within this canvas-world distance of the pointer. */
export const PALETTE_HIT_RADIUS = 56;

/**
 * When the pointer is not over a node, snap to the nearest insertable anchor
 * within this canvas-world distance.
 */
export const PALETTE_SNAP_RADIUS = 140;

const PLACE_X_MIN = 80;
const PLACE_X_MAX = 1090;
const PLACE_Y_MIN = 40;
const PLACE_Y_MAX = 740;

export type PaletteDropMode = "insert" | "configure" | "none";

export type PaletteDropEvaluation = {
  /** Node used as insert-after / configure target, when any. */
  targetId: string | null;
  valid: boolean;
  mode: PaletteDropMode;
  reason: string | null;
};

export type PaletteDragSession = {
  kind: DesignerPaletteKind;
  pointerId: number;
  originClientX: number;
  originClientY: number;
  active: boolean;
  clientX: number;
  clientY: number;
};

export function paletteEntryFor(
  kind: DesignerPaletteKind,
  entries: readonly DesignerPaletteEntry[] = DESIGNER_PALETTE_ENTRIES,
): DesignerPaletteEntry | undefined {
  return entries.find((entry) => entry.kind === kind);
}

export function clampPalettePlacement(
  x: number,
  y: number,
): {
  x: number;
  y: number;
} {
  return {
    x: Math.min(PLACE_X_MAX, Math.max(PLACE_X_MIN, x)),
    y: Math.min(PLACE_Y_MAX, Math.max(PLACE_Y_MIN, y)),
  };
}

export function placeNodeAt(
  document: ProjectDocument,
  nodeId: string,
  x: number,
  y: number,
): ProjectDocument {
  const point = clampPalettePlacement(x, y);
  return {
    nodes: document.nodes.map((node) =>
      node.id === nodeId ? { ...node, x: point.x, y: point.y } : node,
    ),
    edges: document.edges,
  };
}

function distance2(ax: number, ay: number, bx: number, by: number): number {
  const dx = ax - bx;
  const dy = ay - by;
  return dx * dx + dy * dy;
}

function nearestNode(
  document: ProjectDocument,
  worldX: number,
  worldY: number,
  maxRadius: number,
): ProjectNode | null {
  const limit = maxRadius * maxRadius;
  let best: ProjectNode | null = null;
  let bestDist = limit;
  for (const node of document.nodes) {
    const d = distance2(node.x, node.y, worldX, worldY);
    if (d <= bestDist) {
      best = node;
      bestDist = d;
    }
  }
  return best;
}

function insertBlockedReason(
  entry: DesignerPaletteEntry,
  document: ProjectDocument,
  afterId: string,
  graphRuntime: boolean,
): string | null {
  if (!canInsertAfter(document, afterId)) {
    return "Drop on a step with exactly one outgoing path to insert after it.";
  }
  if (entry.outsideParallel && parallelScope(document).has(afterId)) {
    return "Decisions cannot be placed inside a parallel block. Insert before the fork or after the join.";
  }
  if (entry.proofOnly && graphRuntime) {
    if (entry.kind === "wait") {
      return "Wait is proof.v1 only (ADR 0073 rejects wait in graph.v1).";
    }
    if (entry.kind === "delay_until") {
      return "Delay until is proof.v1 only (ADR 0073 rejects wait in graph.v1).";
    }
    if (entry.kind === "sql") {
      return "SQL Query is proof.v1 only (ADR 0073 rejects non-HTTP activities in graph.v1).";
    }
    if (entry.kind === "json_map") {
      return "JSON map is proof.v1 only (ADR 0073 keeps graph.v1 HTTP-mock-only).";
    }
    if (entry.kind === "sql_execute") {
      return "SQL Execute is proof.v1 only (ADR 0073 rejects non-HTTP activities in graph.v1).";
    }
    if (entry.kind === "blob_get" || entry.kind === "blob_put") {
      return "Blob get/put are proof.v1 only (ADR 0073 keeps graph.v1 HTTP-mock-only).";
    }
    if (entry.kind === "child_workflow") {
      return "Invoke Child Workflow is proof.v1 only (ADR 0073 rejects child_workflow in graph.v1).";
    }
    if (entry.kind === "variables") {
      return "Variables is proof authoring only (ADR 0073 rejects set_data in graph.v1).";
    }
    return "This palette entry is proof.v1 only and cannot be used once Decision or parallel is on the canvas.";
  }
  return null;
}

/**
 * Resolve which canvas node the palette drop would use, and whether it is valid.
 * Hover preference: node under the pointer (hit radius), else nearest insertable
 * anchor within snap radius. Configure-only entries (Retry) require an HTTP node.
 */
export function evaluatePaletteDrop(args: {
  kind: DesignerPaletteKind;
  document: ProjectDocument;
  worldX: number;
  worldY: number;
  graphRuntime: boolean;
  entries?: readonly DesignerPaletteEntry[];
}): PaletteDropEvaluation {
  const entry = paletteEntryFor(args.kind, args.entries);
  if (!entry) {
    return {
      targetId: null,
      valid: false,
      mode: "none",
      reason: "Unknown palette entry.",
    };
  }

  if (entry.configureOnly) {
    const hover = nearestNode(
      args.document,
      args.worldX,
      args.worldY,
      PALETTE_HIT_RADIUS,
    );
    if (!hover) {
      return {
        targetId: null,
        valid: false,
        mode: "configure",
        reason: "Drop on an HTTP activity step to attach a retry policy.",
      };
    }
    if (hover.kind !== "http") {
      return {
        targetId: hover.id,
        valid: false,
        mode: "configure",
        reason: "Select an HTTP activity step to attach a retry policy.",
      };
    }
    return {
      targetId: hover.id,
      valid: true,
      mode: "configure",
      reason: null,
    };
  }

  const hover = nearestNode(
    args.document,
    args.worldX,
    args.worldY,
    PALETTE_HIT_RADIUS,
  );
  if (hover) {
    const reason = insertBlockedReason(
      entry,
      args.document,
      hover.id,
      args.graphRuntime,
    );
    return {
      targetId: hover.id,
      valid: reason === null,
      mode: "insert",
      reason,
    };
  }

  const candidates = args.document.nodes.filter(
    (node) =>
      canInsertAfter(args.document, node.id) &&
      insertBlockedReason(entry, args.document, node.id, args.graphRuntime) ===
        null,
  );
  let best: ProjectNode | null = null;
  let bestDist = PALETTE_SNAP_RADIUS * PALETTE_SNAP_RADIUS;
  for (const node of candidates) {
    const d = distance2(node.x, node.y, args.worldX, args.worldY);
    if (d <= bestDist) {
      best = node;
      bestDist = d;
    }
  }
  if (!best) {
    return {
      targetId: null,
      valid: false,
      mode: "insert",
      reason:
        "Drop near a step with one outgoing path. Decision and end steps cannot be insertion points.",
    };
  }
  return {
    targetId: best.id,
    valid: true,
    mode: "insert",
    reason: null,
  };
}

/**
 * Convert a client pointer position into canvas-world coordinates using the
 * viewport element that carries `data-canvas-zoom` (set by WorkflowCanvas).
 */
export function clientToCanvasWorld(
  viewport: HTMLElement,
  clientX: number,
  clientY: number,
): { x: number; y: number } | null {
  const zoomRaw = Number(viewport.dataset.canvasZoom ?? "1");
  const zoom = Number.isFinite(zoomRaw) && zoomRaw > 0 ? zoomRaw : 1;
  const rect = viewport.getBoundingClientRect();
  if (rect.width < 1 || rect.height < 1) return null;
  const x = (clientX - rect.left + viewport.scrollLeft) / zoom;
  const y = (clientY - rect.top + viewport.scrollTop) / zoom;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return { x, y };
}

export function isPointerOverCanvasViewport(
  viewport: HTMLElement | null,
  clientX: number,
  clientY: number,
): boolean {
  if (!viewport) return false;
  const rect = viewport.getBoundingClientRect();
  return (
    clientX >= rect.left &&
    clientX <= rect.right &&
    clientY >= rect.top &&
    clientY <= rect.bottom
  );
}
