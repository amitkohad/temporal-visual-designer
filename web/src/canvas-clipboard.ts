/**
 * Copy / paste / duplicate for Designer canvas selections.
 * Pure document transforms — no React, no system clipboard API.
 */

import { clampGroupDelta } from "./canvas-selection";
import type { DesignerEdge, ProjectDocument, ProjectNode } from "./model";
import { parallelRegions, usesGraphRuntime } from "./workflow-edit-graph";

export const PASTE_OFFSET = { dx: 48, dy: 48 } as const;
const NODE_LIMIT = 50;
const EDGE_LIMIT = 200;

/** Deep-cloned subgraph ready to paste; edges are fully internal. */
export type CanvasClipboard = {
  nodes: ProjectNode[];
  edges: DesignerEdge[];
};

export type ClipboardOk<T> = { ok: true } & T;
export type ClipboardErr = { ok: false; reason: string };
export type ClipboardResult<T> = ClipboardOk<T> | ClipboardErr;

const PROOF_ONLY_KINDS = new Set<ProjectNode["kind"]>([
  "timer",
  "delay_until",
  "subworkflow",
  "update",
  "sql",
  "json_map",
  "blob_get",
  "blob_put",
]);

function cloneNode(node: ProjectNode): ProjectNode {
  return structuredClone(node);
}

function cloneEdge(edge: DesignerEdge): DesignerEdge {
  return structuredClone(edge);
}

function isCopyableKind(kind: ProjectNode["kind"]): boolean {
  return kind !== "start" && kind !== "end";
}

function idPrefix(kind: ProjectNode["kind"]): string {
  return kind;
}

function allocateNodeId(taken: Set<string>, kind: ProjectNode["kind"]): string {
  const prefix = idPrefix(kind);
  let sequence = 1;
  while (taken.has(`${prefix}-${sequence}`)) sequence += 1;
  const id = `${prefix}-${sequence}`;
  taken.add(id);
  return id;
}

function allocateEdgeId(taken: Set<string>, preferred: string): string {
  if (!taken.has(preferred)) {
    taken.add(preferred);
    return preferred;
  }
  let sequence = 1;
  while (taken.has(`${preferred}-${sequence}`)) sequence += 1;
  const id = `${preferred}-${sequence}`;
  taken.add(id);
  return id;
}

/** True when selection includes a fork/join without the full parallel region. */
export function incompleteParallelSelection(
  document: ProjectDocument,
  selectedIds: ReadonlySet<string>,
): boolean {
  for (const region of parallelRegions(document)) {
    const members = new Set<string>([region.forkId]);
    if (region.joinId) members.add(region.joinId);
    for (const branch of region.branches)
      for (const id of branch.nodeIds) members.add(id);
    let any = false;
    let all = true;
    for (const id of members) {
      if (selectedIds.has(id)) any = true;
      else all = false;
    }
    // Selecting only mid-branch bodies (no fork/join) is allowed.
    const touchesScaffold =
      selectedIds.has(region.forkId) ||
      (region.joinId !== null && selectedIds.has(region.joinId));
    if (touchesScaffold && any && !all) return true;
  }
  return false;
}

function clipboardStructureProblem(clipboard: CanvasClipboard): string | null {
  if (clipboard.nodes.length === 0) return "Clipboard is empty.";
  if (clipboard.nodes.some((node) => !isCopyableKind(node.kind))) {
    return "Start and end steps cannot be pasted.";
  }
  const ids = new Set(clipboard.nodes.map((node) => node.id));
  for (const edge of clipboard.edges) {
    if (!ids.has(edge.source) || !ids.has(edge.target)) {
      return "Clipboard edges must stay inside the copied selection.";
    }
  }
  return null;
}

/**
 * Build a clipboard from the current selection.
 * Keeps only local edges (both ends selected). Drops start/end.
 */
export function copySelection(
  document: ProjectDocument,
  selectedIds: readonly string[],
): ClipboardResult<{ clipboard: CanvasClipboard }> {
  const selected = new Set(selectedIds);
  if (incompleteParallelSelection(document, selected)) {
    return {
      ok: false,
      reason:
        "Select the whole parallel block (fork, branches, and join) before copying, or copy branch steps without the fork/join.",
    };
  }
  const nodes = document.nodes
    .filter((node) => selected.has(node.id) && isCopyableKind(node.kind))
    .map(cloneNode);
  if (nodes.length === 0) {
    return {
      ok: false,
      reason:
        "Select one or more steps to copy (start and end cannot be copied).",
    };
  }
  const ids = new Set(nodes.map((node) => node.id));
  const edges = document.edges
    .filter((edge) => ids.has(edge.source) && ids.has(edge.target))
    .map(cloneEdge);
  return { ok: true, clipboard: { nodes, edges } };
}

export function pasteProblem(
  document: ProjectDocument,
  clipboard: CanvasClipboard,
): string | null {
  const structure = clipboardStructureProblem(clipboard);
  if (structure) return structure;
  if (document.nodes.length + clipboard.nodes.length > NODE_LIMIT) {
    return `Paste would exceed the ${NODE_LIMIT}-step limit.`;
  }
  if (document.edges.length + clipboard.edges.length > EDGE_LIMIT) {
    return `Paste would exceed the ${EDGE_LIMIT}-edge limit.`;
  }
  if (
    usesGraphRuntime(document) &&
    clipboard.nodes.some((node) => PROOF_ONLY_KINDS.has(node.kind))
  ) {
    return "Wait, child workflow, Variables, and Blob steps are proof.v1 only and cannot be pasted into a graph.v1 workflow.";
  }
  return null;
}

/**
 * Paste clipboard contents with remapped ids, local edges intact, and a visible offset.
 */
export function pasteClipboard(
  document: ProjectDocument,
  clipboard: CanvasClipboard,
  offset: { dx: number; dy: number } = PASTE_OFFSET,
): ClipboardResult<{
  document: ProjectDocument;
  selectedIds: string[];
  selectedId: string;
}> {
  const problem = pasteProblem(document, clipboard);
  if (problem) return { ok: false, reason: problem };

  const taken = new Set<string>();
  for (const node of document.nodes) taken.add(node.id);
  for (const edge of document.edges) taken.add(edge.id);
  // Reserve clipboard ids so clones never reuse the source ids (even when the
  // destination document does not contain them — e.g. cross-workflow paste).
  for (const node of clipboard.nodes) taken.add(node.id);
  for (const edge of clipboard.edges) taken.add(edge.id);

  const idMap = new Map<string, string>();
  for (const node of clipboard.nodes) {
    idMap.set(node.id, allocateNodeId(taken, node.kind));
  }

  const delta = clampGroupDelta(
    clipboard.nodes,
    clipboard.nodes.map((node) => node.id),
    offset.dx,
    offset.dy,
  );

  const nodes: ProjectNode[] = clipboard.nodes.map((node) => {
    const id = idMap.get(node.id)!;
    const next = cloneNode(node);
    next.id = id;
    next.x = node.x + delta.dx;
    next.y = node.y + delta.dy;
    if (next.decisionRoute && idMap.has(next.decisionRoute.source_node_id)) {
      next.decisionRoute = {
        ...next.decisionRoute,
        source_node_id: idMap.get(next.decisionRoute.source_node_id)!,
      };
    }
    if (next.decisionConfig) {
      next.decisionConfig = {
        ...next.decisionConfig,
        rules: next.decisionConfig.rules.map((rule) => {
          if (
            (rule.left.kind === "status_code" ||
              rule.left.kind === "approval_outcome") &&
            idMap.has(rule.left.nodeId)
          ) {
            return {
              ...rule,
              left: {
                ...rule.left,
                nodeId: idMap.get(rule.left.nodeId)!,
              },
            };
          }
          return rule;
        }),
      };
    }
    if (
      next.variable &&
      next.variable.source.kind === "step" &&
      idMap.has(next.variable.source.nodeId)
    ) {
      next.variable = {
        ...next.variable,
        source: {
          ...next.variable.source,
          nodeId: idMap.get(next.variable.source.nodeId)!,
        },
      };
    }
    return next;
  });

  const edges: DesignerEdge[] = clipboard.edges.map((edge) => {
    const source = idMap.get(edge.source)!;
    const target = idMap.get(edge.target)!;
    const preferred = edge.label
      ? `${source}-${edge.label.toLowerCase()}`
      : `${source}-${target}`;
    return {
      ...cloneEdge(edge),
      id: allocateEdgeId(taken, preferred),
      source,
      target,
    };
  });

  const selectedIds = nodes.map((node) => node.id);
  return {
    ok: true,
    document: {
      nodes: [...document.nodes, ...nodes],
      edges: [...document.edges, ...edges],
    },
    selectedIds,
    selectedId: selectedIds[selectedIds.length - 1]!,
  };
}

/** Copy then paste the current selection in one undoable replace. */
export function duplicateSelection(
  document: ProjectDocument,
  selectedIds: readonly string[],
  offset: { dx: number; dy: number } = PASTE_OFFSET,
): ClipboardResult<{
  document: ProjectDocument;
  selectedIds: string[];
  selectedId: string;
  clipboard: CanvasClipboard;
}> {
  const copied = copySelection(document, selectedIds);
  if (!copied.ok) return copied;
  const pasted = pasteClipboard(document, copied.clipboard, offset);
  if (!pasted.ok) return pasted;
  return {
    ok: true,
    document: pasted.document,
    selectedIds: pasted.selectedIds,
    selectedId: pasted.selectedId,
    clipboard: copied.clipboard,
  };
}
