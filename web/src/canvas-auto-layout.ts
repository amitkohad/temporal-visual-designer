/**
 * Hierarchical / layered auto-layout for the Designer canvas (TVD-33).
 * Pure: returns a new document with positions only — edges and semantics unchanged.
 * Preserves decision branch order and parallel fork/join column structure.
 */
import { LAYOUT_BOUNDS, type ProjectDocument, type ProjectNode } from "./model";
import { parallelRegions } from "./workflow-edit-graph";
import { branchNumber } from "./workflow-edit-wire";

export type AutoLayoutOptions = {
  layerGap?: number;
  columnGap?: number;
  originX?: number;
  originY?: number;
};

const DEFAULTS = {
  layerGap: 120,
  columnGap: 180,
  originX: 570,
  originY: 80,
} as const;

const clamp = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(max, value));

function outgoing(
  document: ProjectDocument,
  nodeId: string,
): ProjectDocument["edges"] {
  return document.edges.filter((edge) => edge.source === nodeId);
}

function incoming(
  document: ProjectDocument,
  nodeId: string,
): ProjectDocument["edges"] {
  return document.edges.filter((edge) => edge.target === nodeId);
}

/** Stable left-to-right order for siblings leaving the same source. */
function edgeOrderKey(
  document: ProjectDocument,
  edge: ProjectDocument["edges"][number],
): string {
  const source = document.nodes.find((node) => node.id === edge.source);
  if (source?.kind === "parallel" || source?.kind === "decision") {
    const label = edge.label ?? "";
    if (source.kind === "parallel") {
      const n = branchNumber(label);
      return Number.isFinite(n)
        ? `p${String(n).padStart(4, "0")}`
        : `p_${label}`;
    }
    // Decision: keep authored port order; Approved before Rejected as a fallback.
    if (label === "Approved") return "d0_Approved";
    if (label === "Rejected") return "d1_Rejected";
    if (source.decisionConfig) {
      const ports = [
        ...source.decisionConfig.rules.map((rule) => rule.port),
        source.decisionConfig.defaultPort,
      ];
      const index = ports.indexOf(label);
      if (index >= 0) return `d${String(index).padStart(4, "0")}_${label}`;
    }
    return `d_${label}`;
  }
  return `e_${edge.target}`;
}

function sortEdges(
  document: ProjectDocument,
  edges: ProjectDocument["edges"],
): ProjectDocument["edges"] {
  return [...edges].sort((left, right) =>
    edgeOrderKey(document, left).localeCompare(edgeOrderKey(document, right)),
  );
}

/**
 * Longest-path ranks from start. Parallel interiors get ranks relative to their
 * fork so join sits below every branch. Cycles/unreachables fall back to 0.
 */
export function assignLayers(document: ProjectDocument): Map<string, number> {
  const ranks = new Map<string, number>();
  const byId = new Map(document.nodes.map((node) => [node.id, node]));
  const regions = parallelRegions(document);
  const forkIds = new Set(regions.map((region) => region.forkId));
  const joinIds = new Set(
    regions.map((region) => region.joinId).filter(Boolean) as string[],
  );
  const branchMember = new Map<string, { forkId: string; port: string }>();
  for (const region of regions) {
    for (const branch of region.branches) {
      for (const id of branch.nodeIds) {
        branchMember.set(id, { forkId: region.forkId, port: branch.port });
      }
    }
  }

  const starts = document.nodes.filter(
    (node) => node.kind === "start" || incoming(document, node.id).length === 0,
  );
  for (const start of starts) ranks.set(start.id, 0);

  // Relax longest-path over a topo-ish walk (bounded iterations).
  for (let pass = 0; pass < document.nodes.length + 2; pass += 1) {
    for (const node of document.nodes) {
      const preds = incoming(document, node.id);
      if (preds.length === 0) {
        if (!ranks.has(node.id)) ranks.set(node.id, 0);
        continue;
      }
      let best = 0;
      for (const edge of preds) {
        const sourceRank = ranks.get(edge.source);
        if (sourceRank === undefined) continue;
        best = Math.max(best, sourceRank + 1);
      }
      const current = ranks.get(node.id);
      if (current === undefined || best > current) ranks.set(node.id, best);
    }
  }

  // Re-pack parallel regions: fork → branch columns → join.
  for (const region of regions) {
    const forkRank = ranks.get(region.forkId) ?? 0;
    let deepest = forkRank;
    for (const branch of region.branches) {
      let rank = forkRank + 1;
      for (const id of branch.nodeIds) {
        ranks.set(id, rank);
        deepest = Math.max(deepest, rank);
        rank += 1;
      }
    }
    if (region.joinId) ranks.set(region.joinId, deepest + 1);
    void forkIds;
    void joinIds;
    void branchMember;
    void byId;
  }

  for (const node of document.nodes) {
    if (!ranks.has(node.id)) ranks.set(node.id, 0);
  }
  return ranks;
}

function orderInLayer(
  document: ProjectDocument,
  layer: string[],
  ranks: Map<string, number>,
): string[] {
  const regions = parallelRegions(document);
  const branchIndex = new Map<string, number>();
  for (const region of regions) {
    region.branches.forEach((branch, index) => {
      for (const id of branch.nodeIds) branchIndex.set(id, index);
      // Fork/join share the region's horizontal center (index midpoint).
      branchIndex.set(region.forkId, (region.branches.length - 1) / 2);
      if (region.joinId)
        branchIndex.set(region.joinId, (region.branches.length - 1) / 2);
    });
  }

  const barycenter = (id: string): number => {
    if (branchIndex.has(id)) return branchIndex.get(id)!;
    const preds = incoming(document, id);
    if (preds.length === 0) return 0;
    let sum = 0;
    let weight = 0;
    for (const edge of preds) {
      const sourceRank = ranks.get(edge.source) ?? 0;
      const siblings = sortEdges(document, outgoing(document, edge.source));
      const index = siblings.findIndex((item) => item.id === edge.id);
      sum += sourceRank * 100 + (index >= 0 ? index : 0);
      weight += 1;
    }
    return weight === 0 ? 0 : sum / weight;
  };

  return [...layer].sort((left, right) => {
    const diff = barycenter(left) - barycenter(right);
    if (diff !== 0) return diff;
    return left.localeCompare(right);
  });
}

function placeCoordinates(
  document: ProjectDocument,
  ranks: Map<string, number>,
  options: Required<AutoLayoutOptions>,
): Map<string, { x: number; y: number }> {
  const positions = new Map<string, { x: number; y: number }>();
  const byRank = new Map<number, string[]>();
  for (const node of document.nodes) {
    const rank = ranks.get(node.id) ?? 0;
    const list = byRank.get(rank) ?? [];
    list.push(node.id);
    byRank.set(rank, list);
  }

  const ranksSorted = [...byRank.keys()].sort((a, b) => a - b);
  for (const rank of ranksSorted) {
    const ordered = orderInLayer(document, byRank.get(rank)!, ranks);
    const width = Math.max(0, ordered.length - 1) * options.columnGap;
    const startX = options.originX - width / 2;
    ordered.forEach((id, index) => {
      positions.set(id, {
        x: clamp(
          startX + index * options.columnGap,
          LAYOUT_BOUNDS.xMin,
          LAYOUT_BOUNDS.xMax,
        ),
        y: clamp(
          options.originY + rank * options.layerGap,
          LAYOUT_BOUNDS.yMin,
          LAYOUT_BOUNDS.yMax,
        ),
      });
    });
  }

  // Structure pass: pin fork/join to the center of their branch columns and
  // stack each branch as a vertical lane under the fork.
  for (const region of parallelRegions(document)) {
    const forkPos = positions.get(region.forkId);
    if (!forkPos) continue;
    const branchCount = Math.max(1, region.branches.length);
    const span = (branchCount - 1) * options.columnGap;
    const left = forkPos.x - span / 2;
    let joinY = forkPos.y + options.layerGap;
    region.branches.forEach((branch, index) => {
      const columnX = clamp(
        left + index * options.columnGap,
        LAYOUT_BOUNDS.xMin,
        LAYOUT_BOUNDS.xMax,
      );
      branch.nodeIds.forEach((id, depth) => {
        const y = clamp(
          forkPos.y + (depth + 1) * options.layerGap,
          LAYOUT_BOUNDS.yMin,
          LAYOUT_BOUNDS.yMax,
        );
        positions.set(id, { x: columnX, y });
        joinY = Math.max(joinY, y + options.layerGap);
      });
      if (branch.nodeIds.length === 0) {
        // Empty branch still reserves a lane under the fork.
        joinY = Math.max(joinY, forkPos.y + options.layerGap);
      }
    });
    positions.set(region.forkId, {
      x: clamp(forkPos.x, LAYOUT_BOUNDS.xMin, LAYOUT_BOUNDS.xMax),
      y: forkPos.y,
    });
    if (region.joinId) {
      positions.set(region.joinId, {
        x: clamp(forkPos.x, LAYOUT_BOUNDS.xMin, LAYOUT_BOUNDS.xMax),
        y: clamp(joinY, LAYOUT_BOUNDS.yMin, LAYOUT_BOUNDS.yMax),
      });
    }
  }

  // Decision spread: place each distinct out-target in port order under the
  // decision. Targets may sit on different longest-path ranks (e.g. default →
  // end vs match → step → end); still keep horizontal branch separation.
  for (const node of document.nodes) {
    if (node.kind !== "decision") continue;
    const outs = sortEdges(document, outgoing(document, node.id));
    if (outs.length < 2) continue;
    const decisionPos = positions.get(node.id);
    if (!decisionPos) continue;
    const targets = outs
      .map((edge) => edge.target)
      .filter((id, index, all) => all.indexOf(id) === index);
    if (targets.length < 2) continue;
    const width = (targets.length - 1) * options.columnGap;
    const startX = decisionPos.x - width / 2;
    targets.forEach((id, index) => {
      const current = positions.get(id);
      if (!current) return;
      const columnX = clamp(
        startX + index * options.columnGap,
        LAYOUT_BOUNDS.xMin,
        LAYOUT_BOUNDS.xMax,
      );
      const dx = columnX - current.x;
      positions.set(id, {
        x: columnX,
        y: Math.max(
          current.y,
          clamp(
            decisionPos.y + options.layerGap,
            LAYOUT_BOUNDS.yMin,
            LAYOUT_BOUNDS.yMax,
          ),
        ),
      });
      // Shift exclusive descendants of this branch head by the same dx so
      // longer arms stay under their port column.
      if (dx === 0) return;
      const queue = [...outgoing(document, id).map((edge) => edge.target)];
      const seen = new Set<string>([id, node.id]);
      while (queue.length) {
        const nextId = queue.shift()!;
        if (seen.has(nextId)) continue;
        seen.add(nextId);
        // Stop at nodes that also receive edges from outside this arm.
        const preds = incoming(document, nextId);
        const onlyFromArm = preds.every(
          (edge) => seen.has(edge.source) || edge.source === id,
        );
        if (!onlyFromArm) continue;
        const pos = positions.get(nextId);
        if (pos) {
          positions.set(nextId, {
            x: clamp(pos.x + dx, LAYOUT_BOUNDS.xMin, LAYOUT_BOUNDS.xMax),
            y: pos.y,
          });
        }
        for (const edge of outgoing(document, nextId)) queue.push(edge.target);
      }
    });
  }

  return positions;
}

/** True when every node already matches the proposed coordinates. */
export function layoutUnchanged(
  document: ProjectDocument,
  positions: Map<string, { x: number; y: number }>,
): boolean {
  return document.nodes.every((node) => {
    const next = positions.get(node.id);
    return next !== undefined && next.x === node.x && next.y === node.y;
  });
}

/**
 * Returns a new document with layout positions applied. Edges, ids, and node
 * payloads are preserved. No-op (same document reference) when nothing moves.
 */
export function autoLayoutDocument(
  document: ProjectDocument,
  options: AutoLayoutOptions = {},
): ProjectDocument {
  if (document.nodes.length === 0) return document;
  const merged: Required<AutoLayoutOptions> = {
    layerGap: options.layerGap ?? DEFAULTS.layerGap,
    columnGap: options.columnGap ?? DEFAULTS.columnGap,
    originX: options.originX ?? DEFAULTS.originX,
    originY: options.originY ?? DEFAULTS.originY,
  };
  const ranks = assignLayers(document);
  const positions = placeCoordinates(document, ranks, merged);
  if (layoutUnchanged(document, positions)) return document;
  const nodes: ProjectNode[] = document.nodes.map((node) => {
    const next = positions.get(node.id);
    if (!next || (next.x === node.x && next.y === node.y)) return node;
    return { ...node, x: next.x, y: next.y };
  });
  return { nodes, edges: document.edges };
}
