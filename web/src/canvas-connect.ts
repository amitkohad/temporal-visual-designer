/**
 * Canvas port-to-port connect / rewire / delete (TVD-31).
 * Pure graph edits; no DOM. Respects decision ports, fork/join pairing,
 * single-predecessor (non-join), and one edge per source port.
 */
import type { DesignerEdge, ProjectDocument, ProjectNode } from "./model";
import { parallelRegions, parallelScope } from "./workflow-edit-graph";
import { BRANCH_PORT, branchNumber } from "./workflow-edit-wire";

export type GraphEditResult =
  | { ok: true; document: ProjectDocument; selectedId: string }
  | { ok: false; message: string };

export type PortSide = "in" | "out";

export type PortRef = {
  nodeId: string;
  port: string;
  side: PortSide;
};

export type PortAnchor = PortRef & {
  x: number;
  y: number;
  node: ProjectNode;
};

/** World-space snap radius for auto-connect near a valid neighbor. */
export const AUTO_CONNECT_RADIUS = 48;

const EDGE_LIMIT = 200;
const fail = (message: string): GraphEditResult => ({ ok: false, message });

function stripTargetPort(edge: DesignerEdge): DesignerEdge {
  const { targetPort: _discard, ...rest } = edge;
  return rest;
}

export function namedPortsForNode(
  document: ProjectDocument,
  nodeId: string,
): { inputs: string[]; outputs: string[] } | null {
  const node = document.nodes.find((item) => item.id === nodeId);
  if (!node) return null;
  if (node.kind === "start") return { inputs: [], outputs: ["out"] };
  if (node.kind === "end") return { inputs: ["in"], outputs: [] };
  if (node.kind === "decision") {
    if (node.decisionConfig) {
      return {
        inputs: ["in"],
        outputs: [
          ...node.decisionConfig.rules.map((rule) => rule.port),
          node.decisionConfig.defaultPort,
        ],
      };
    }
    const fromEdges = document.edges
      .filter((edge) => edge.source === nodeId && edge.label)
      .map((edge) => edge.label!);
    return {
      inputs: ["in"],
      outputs: fromEdges.length > 0 ? fromEdges : ["Approved", "Rejected"],
    };
  }
  if (node.kind === "parallel") {
    const outputs = document.edges
      .filter((edge) => edge.source === nodeId && edge.label)
      .map((edge) => edge.label!)
      .sort((left, right) => branchNumber(left) - branchNumber(right));
    return { inputs: ["in"], outputs: outputs.length ? outputs : ["branch_1"] };
  }
  if (node.kind === "join") {
    const inputs = document.edges
      .filter((edge) => edge.target === nodeId && edge.targetPort)
      .map((edge) => edge.targetPort!)
      .sort((left, right) => branchNumber(left) - branchNumber(right));
    const region = parallelRegions(document).find(
      (item) => item.joinId === nodeId,
    );
    const fromFork =
      region?.branches
        .map((branch) => branch.port)
        .sort((left, right) => branchNumber(left) - branchNumber(right)) ?? [];
    return {
      inputs: inputs.length
        ? inputs
        : fromFork.length
          ? fromFork
          : ["branch_1"],
      outputs: ["out"],
    };
  }
  return { inputs: ["in"], outputs: ["out"] };
}

function nodeRadius(node: ProjectNode): number {
  return node.kind === "decision"
    ? 44
    : node.kind === "start" || node.kind === "end"
      ? 28
      : 32;
}

/** Stable world-space anchors for every named port on the document. */
export function portAnchors(document: ProjectDocument): PortAnchor[] {
  const anchors: PortAnchor[] = [];
  for (const node of document.nodes) {
    const ports = namedPortsForNode(document, node.id);
    if (!ports) continue;
    const radius = nodeRadius(node);
    const place = (names: string[], side: PortSide) => {
      const count = names.length;
      names.forEach((port, index) => {
        const spread =
          count === 1 ? 0 : (index - (count - 1) / 2) * Math.min(36, radius);
        anchors.push({
          nodeId: node.id,
          port,
          side,
          node,
          x: node.x + spread,
          y: side === "in" ? node.y - radius : node.y + radius,
        });
      });
    };
    place(ports.inputs, "in");
    place(ports.outputs, "out");
  }
  return anchors;
}

export function edgeAtSourcePort(
  document: ProjectDocument,
  nodeId: string,
  port: string,
): DesignerEdge | undefined {
  const node = document.nodes.find((item) => item.id === nodeId);
  if (!node) return undefined;
  if (node.kind === "decision" || node.kind === "parallel") {
    return document.edges.find(
      (edge) => edge.source === nodeId && edge.label === port,
    );
  }
  return document.edges.find((edge) => edge.source === nodeId);
}

function edgeUsesTargetPort(
  edge: DesignerEdge,
  nodeId: string,
  port: string,
): boolean {
  if (edge.target !== nodeId) return false;
  if (edge.targetPort !== undefined) return edge.targetPort === port;
  return port === "in";
}

export function edgeAtTargetPort(
  document: ProjectDocument,
  nodeId: string,
  port: string,
): DesignerEdge | undefined {
  return document.edges.find((edge) => edgeUsesTargetPort(edge, nodeId, port));
}

function allocateEdgeId(
  document: ProjectDocument,
  sourceId: string,
  sourcePort: string,
  targetId: string,
): string {
  const base = `${sourceId}-${sourcePort}-${targetId}`;
  if (!document.edges.some((edge) => edge.id === base)) return base;
  let sequence = 2;
  while (document.edges.some((edge) => edge.id === `${base}-${sequence}`))
    sequence += 1;
  return `${base}-${sequence}`;
}

function buildEdge(
  document: ProjectDocument,
  source: ProjectNode,
  sourcePort: string,
  target: ProjectNode,
  targetPort: string,
  id?: string,
): DesignerEdge {
  const edge: DesignerEdge = {
    id: id ?? allocateEdgeId(document, source.id, sourcePort, target.id),
    source: source.id,
    target: target.id,
  };
  if (source.kind === "decision" || source.kind === "parallel") {
    edge.label = sourcePort;
  }
  if (target.kind === "join") {
    edge.targetPort = targetPort;
  }
  return edge;
}

function wouldOrphanTarget(
  document: ProjectDocument,
  edge: DesignerEdge,
  nextTargetId?: string,
): boolean {
  if (nextTargetId !== undefined && edge.target === nextTargetId) return false;
  const target = document.nodes.find((node) => node.id === edge.target);
  if (!target || target.kind === "start") return false;
  return !document.edges.some(
    (item) => item.id !== edge.id && item.target === edge.target,
  );
}

function parallelJoinFor(
  document: ProjectDocument,
  forkId: string,
): string | null {
  return (
    parallelRegions(document).find((region) => region.forkId === forkId)
      ?.joinId ?? null
  );
}

function branchPortForNode(
  document: ProjectDocument,
  nodeId: string,
): string | null {
  for (const region of parallelRegions(document)) {
    for (const branch of region.branches) {
      if (branch.nodeIds.includes(nodeId) || branch.port === nodeId)
        return branch.port;
      if (
        document.edges.some(
          (edge) =>
            edge.source === region.forkId &&
            edge.label === branch.port &&
            edge.target === nodeId,
        )
      )
        return branch.port;
    }
  }
  return null;
}

/**
 * Validates a proposed connection. `replaceEdgeId` is the edge being rewired
 * (excluded from occupancy and orphan checks).
 */
export function connectionProblem(
  document: ProjectDocument,
  sourceId: string,
  sourcePort: string,
  targetId: string,
  targetPort: string,
  replaceEdgeId?: string,
): string | null {
  if (sourceId === targetId) return "A step cannot connect to itself.";
  const source = document.nodes.find((node) => node.id === sourceId);
  const target = document.nodes.find((node) => node.id === targetId);
  if (!source || !target) return "Choose existing steps.";
  if (target.kind === "start") return "Nothing can connect into Start.";
  if (source.kind === "end") return "End has no outgoing connector.";

  const sourcePorts = namedPortsForNode(document, sourceId);
  const targetPorts = namedPortsForNode(document, targetId);
  if (!sourcePorts?.outputs.includes(sourcePort))
    return `Source port "${sourcePort}" is not available on that step.`;
  if (!targetPorts?.inputs.includes(targetPort))
    return `Target port "${targetPort}" is not available on that step.`;

  if (
    (source.kind === "parallel" || target.kind === "join") &&
    !BRANCH_PORT.test(source.kind === "parallel" ? sourcePort : targetPort)
  )
    return "Fork and join ports must use branch_N names.";

  if (source.kind === "parallel") {
    const joinId = parallelJoinFor(document, sourceId);
    if (target.kind === "join" && joinId && targetId !== joinId)
      return "A fork can only join through its paired join step.";
    if (target.kind === "join" && targetPort !== sourcePort)
      return "Fork branch ports must match the join branch port.";
  }

  if (target.kind === "join") {
    const region = parallelRegions(document).find(
      (item) => item.joinId === targetId,
    );
    if (region && !region.branches.some((branch) => branch.port === targetPort))
      return "That join branch port is not part of the paired fork.";
    if (source.kind !== "parallel") {
      const branch = branchPortForNode(document, sourceId);
      if (branch && branch !== targetPort)
        return "Connect this branch to its matching join port.";
      if (!branch && parallelScope(document).has(sourceId) === false) {
        // Allow only when the source is already inside this parallel region,
        // or is the paired fork (handled above).
        const inside = region?.branches.some((item) =>
          item.nodeIds.includes(sourceId),
        );
        if (!inside)
          return "Only steps inside a parallel branch can connect into its join.";
      }
    }
  }

  if (
    target.kind !== "join" &&
    parallelScope(document).has(targetId) &&
    !parallelScope(document).has(sourceId)
  )
    return "Branches cannot jump into a parallel block.";

  if (
    source.kind !== "decision" &&
    source.kind !== "parallel" &&
    parallelScope(document).has(sourceId) &&
    !parallelScope(document).has(targetId) &&
    target.kind !== "join"
  )
    return "Finish a parallel branch at its join before leaving the block.";

  const occupiedSource = edgeAtSourcePort(document, sourceId, sourcePort);
  if (occupiedSource && occupiedSource.id !== replaceEdgeId)
    return "That output port already has a connector. Rewire it or delete it first.";

  if (target.kind !== "join") {
    const occupiedTarget = document.edges.find(
      (edge) => edge.target === targetId && edge.id !== replaceEdgeId,
    );
    if (occupiedTarget)
      return "That step already has a predecessor. Rewire the existing connector instead.";
  } else {
    const occupiedJoin = edgeAtTargetPort(document, targetId, targetPort);
    if (occupiedJoin && occupiedJoin.id !== replaceEdgeId)
      return "That join branch port already has a connector.";
  }

  if (!replaceEdgeId && document.edges.length >= EDGE_LIMIT)
    return "This workflow already has the maximum number of connectors.";

  return null;
}

export function connectPorts(
  document: ProjectDocument,
  sourceId: string,
  sourcePort: string,
  targetId: string,
  targetPort: string,
): GraphEditResult {
  const problem = connectionProblem(
    document,
    sourceId,
    sourcePort,
    targetId,
    targetPort,
  );
  if (problem) return fail(problem);
  const source = document.nodes.find((node) => node.id === sourceId)!;
  const target = document.nodes.find((node) => node.id === targetId)!;
  const edge = buildEdge(document, source, sourcePort, target, targetPort);
  return {
    ok: true,
    selectedId: sourceId,
    document: {
      nodes: document.nodes,
      edges: [...document.edges, edge],
    },
  };
}

export function rewireEdge(
  document: ProjectDocument,
  edgeId: string,
  end: "source" | "target",
  nodeId: string,
  port: string,
): GraphEditResult {
  const edge = document.edges.find((item) => item.id === edgeId);
  if (!edge) return fail("That connector no longer exists.");
  const sourceId = end === "source" ? nodeId : edge.source;
  const targetId = end === "target" ? nodeId : edge.target;
  const source = document.nodes.find((node) => node.id === sourceId);
  const target = document.nodes.find((node) => node.id === targetId);
  if (!source || !target) return fail("Choose existing steps.");

  const sourcePort =
    end === "source"
      ? port
      : source.kind === "decision" || source.kind === "parallel"
        ? (edge.label ?? port)
        : (namedPortsForNode(document, sourceId)?.outputs[0] ?? "out");
  const targetPort =
    end === "target"
      ? port
      : target.kind === "join"
        ? (edge.targetPort ?? port)
        : (namedPortsForNode(document, targetId)?.inputs[0] ?? "in");

  if (end === "target" && wouldOrphanTarget(document, edge, targetId))
    return fail(
      "Rerouting would leave the previous target step unreachable. Delete or reconnect it first.",
    );

  const problem = connectionProblem(
    document,
    sourceId,
    sourcePort,
    targetId,
    targetPort,
    edgeId,
  );
  if (problem) return fail(problem);

  const next = buildEdge(
    document,
    source,
    sourcePort,
    target,
    targetPort,
    edge.id,
  );
  // Preserve id; drop stale label/targetPort via rebuild.
  const cleaned =
    target.kind === "join" ? next : stripTargetPort({ ...next, id: edge.id });
  return {
    ok: true,
    selectedId: sourceId,
    document: {
      nodes: document.nodes,
      edges: document.edges.map((item) =>
        item.id === edgeId ? { ...cleaned, id: edge.id } : item,
      ),
    },
  };
}

export function deleteConnector(
  document: ProjectDocument,
  edgeId: string,
): GraphEditResult {
  const edge = document.edges.find((item) => item.id === edgeId);
  if (!edge) return fail("That connector no longer exists.");
  const source = document.nodes.find((node) => node.id === edge.source);
  if (source?.kind === "parallel")
    return fail(
      "Remove a parallel branch from the fork editor instead of deleting its connector.",
    );
  if (source?.kind === "decision" && source.decisionConfig) {
    const ports = new Set([
      ...source.decisionConfig.rules.map((rule) => rule.port),
      source.decisionConfig.defaultPort,
    ]);
    if (edge.label && ports.has(edge.label))
      return fail(
        "Decision branches stay wired. Retarget the branch or remove the rule in the decision editor.",
      );
  }
  if (wouldOrphanTarget(document, edge))
    return fail(
      "Deleting this connector would leave its target unreachable. Rewire it first.",
    );
  return {
    ok: true,
    selectedId: edge.source,
    document: {
      nodes: document.nodes,
      edges: document.edges.filter((item) => item.id !== edgeId),
    },
  };
}

function distance(ax: number, ay: number, bx: number, by: number): number {
  const dx = ax - bx;
  const dy = ay - by;
  return Math.hypot(dx, dy);
}

/** Nearest valid input (or output) within the auto-connect radius. */
export function findNearestValidPort(
  document: ProjectDocument,
  from: PortRef,
  x: number,
  y: number,
  radius: number = AUTO_CONNECT_RADIUS,
  replaceEdgeId?: string,
): PortAnchor | null {
  const opposite: PortSide = from.side === "out" ? "in" : "out";
  let best: PortAnchor | null = null;
  let bestDistance = radius;
  for (const anchor of portAnchors(document)) {
    if (anchor.side !== opposite) continue;
    if (anchor.nodeId === from.nodeId) continue;
    const d = distance(x, y, anchor.x, anchor.y);
    if (d > bestDistance) continue;
    const problem =
      from.side === "out"
        ? connectionProblem(
            document,
            from.nodeId,
            from.port,
            anchor.nodeId,
            anchor.port,
            replaceEdgeId,
          )
        : connectionProblem(
            document,
            anchor.nodeId,
            anchor.port,
            from.nodeId,
            from.port,
            replaceEdgeId,
          );
    if (problem) continue;
    best = anchor;
    bestDistance = d;
  }
  return best;
}

/**
 * Completes a connector gesture: new edge from a free output, or rewire when
 * the output already has an edge / an explicit edge id is supplied.
 */
export function completeConnectorDrop(
  document: ProjectDocument,
  draft: {
    sourceId: string;
    sourcePort: string;
    replaceEdgeId?: string;
  },
  targetId: string,
  targetPort: string,
): GraphEditResult {
  if (draft.replaceEdgeId) {
    return rewireEdge(
      document,
      draft.replaceEdgeId,
      "target",
      targetId,
      targetPort,
    );
  }
  const existing = edgeAtSourcePort(document, draft.sourceId, draft.sourcePort);
  if (existing) {
    return rewireEdge(document, existing.id, "target", targetId, targetPort);
  }
  return connectPorts(
    document,
    draft.sourceId,
    draft.sourcePort,
    targetId,
    targetPort,
  );
}

export function defaultTargetPort(
  document: ProjectDocument,
  sourceId: string,
  sourcePort: string,
  targetId: string,
): string {
  const target = document.nodes.find((node) => node.id === targetId);
  if (!target) return "in";
  if (target.kind !== "join") return "in";
  if (
    document.nodes.find((node) => node.id === sourceId)?.kind === "parallel"
  ) {
    return sourcePort;
  }
  return branchPortForNode(document, sourceId) ?? sourcePort;
}
