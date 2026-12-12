/** graph.v1 authoring operations: HTTP steps, rule decisions, parallel fork/join. Pure and immutable. */
import type {
  ApprovalOnReject,
  ConditionOperand,
  DecisionConfig,
  DecisionRule,
  DesignerEdge,
  HttpNodeConfig,
  JsonMapNodeConfig,
  ProjectDocument,
  ProjectNode,
  SqlNodeConfig,
} from "./model";
import { isIdentifier } from "./project-api";
import { allocateStepId, canInsertAfter } from "./workflow-edit";
import {
  BRANCH_PORT,
  branchNumber,
  decisionConfigProblem,
  defaultHttpConfig,
  defaultJsonMapConfig,
  defaultSqlConfig,
  httpConfigProblem,
  jsonMapConfigProblem,
  MAX_BRANCHES,
  MAX_RULES,
  MIN_BRANCHES,
  ruleProblem,
  sqlConfigProblem,
} from "./workflow-edit-wire";

export type GraphEditResult =
  | { ok: true; document: ProjectDocument; selectedId: string }
  | { ok: false; message: string };

const NODE_LIMIT = 50;
const clamp = (value: number, minimum: number, maximum: number): number =>
  Math.max(minimum, Math.min(maximum, value));
const fail = (message: string): GraphEditResult => ({ ok: false, message });

export type ParallelBranch = {
  port: string;
  edgeId: string;
  nodeIds: string[];
};
export type ParallelRegion = {
  forkId: string;
  joinId: string | null;
  branches: ParallelBranch[];
};

export function parallelRegions(document: ProjectDocument): ParallelRegion[] {
  const byId = new Map(document.nodes.map((node) => [node.id, node]));
  return document.nodes
    .filter((node) => node.kind === "parallel")
    .map((fork) => {
      let joinId: string | null = null;
      const branches = document.edges
        .filter((edge) => edge.source === fork.id)
        .sort(
          (left, right) =>
            branchNumber(left.label ?? "") - branchNumber(right.label ?? ""),
        )
        .map((edge) => {
          const nodeIds: string[] = [];
          let current = byId.get(edge.target);
          const seen = new Set<string>();
          while (current && !seen.has(current.id)) {
            if (current.kind === "join") {
              joinId = current.id;
              break;
            }
            seen.add(current.id);
            nodeIds.push(current.id);
            const next = document.edges.filter(
              (item) => item.source === current!.id,
            );
            if (next.length !== 1) break;
            current = byId.get(next[0].target);
          }
          return { port: edge.label ?? "", edgeId: edge.id, nodeIds };
        });
      return { forkId: fork.id, joinId, branches };
    });
}

/** Branch bodies and the fork/join nodes themselves; decisions and forks cannot be inserted there. */
export function parallelScope(document: ProjectDocument): Set<string> {
  const scope = new Set<string>();
  for (const region of parallelRegions(document)) {
    scope.add(region.forkId);
    if (region.joinId) scope.add(region.joinId);
    for (const branch of region.branches)
      for (const id of branch.nodeIds) scope.add(id);
  }
  return scope;
}

export function usesGraphRuntime(document: ProjectDocument): boolean {
  return document.nodes.some(
    (node) =>
      node.kind === "decision" ||
      node.kind === "parallel" ||
      node.kind === "join",
  );
}

function firstEnd(document: ProjectDocument): ProjectNode | undefined {
  return document.nodes.find((node) => node.kind === "end");
}

function upstream(
  document: ProjectDocument,
  startId: string,
  kind: ProjectNode["kind"],
): ProjectNode | undefined {
  const byId = new Map(document.nodes.map((node) => [node.id, node]));
  const seen = new Set<string>();
  let current = byId.get(startId);
  while (current && !seen.has(current.id)) {
    if (current.kind === kind) return current;
    seen.add(current.id);
    const incoming = document.edges.filter(
      (edge) => edge.target === current!.id,
    );
    if (incoming.length !== 1) return undefined;
    current = byId.get(incoming[0].source);
  }
  return undefined;
}

function strip(edge: DesignerEdge): DesignerEdge {
  const { targetPort: _discard, ...rest } = edge;
  return rest;
}

function placed(source: ProjectNode, dx: number, dy: number) {
  return {
    x: clamp(source.x + dx, 80, 1090),
    y: clamp(source.y + dy, 40, 740),
  };
}

function insertPreconditions(
  document: ProjectDocument,
  afterId: string,
  added: number,
): { source: ProjectNode; outgoing: DesignerEdge } | string {
  if (document.nodes.length + added > NODE_LIMIT)
    return "This workflow already has the maximum number of steps.";
  if (!canInsertAfter(document, afterId))
    return "Select a step with exactly one outgoing path to insert after it.";
  const source = document.nodes.find((node) => node.id === afterId)!;
  const outgoing = document.edges.find((edge) => edge.source === afterId)!;
  return { source, outgoing };
}

export function insertHttpStep(
  document: ProjectDocument,
  afterId: string,
): GraphEditResult {
  const pre = insertPreconditions(document, afterId, 1);
  if (typeof pre === "string") return fail(pre);
  const { source, outgoing } = pre;
  const id = allocateStepId(document, "http");
  const node: ProjectNode = {
    id,
    kind: "http",
    label: "HTTP request",
    description: "Mock fixture not selected",
    ...placed(source, 120, 96),
    http: defaultHttpConfig(),
    policy: {
      timeoutSeconds: 30,
      maximumAttempts: 1,
      initialIntervalSeconds: 1,
      backoffCoefficient: 2,
      maximumIntervalSeconds: null,
      nonRetryableErrorTypes: [],
    },
  };
  return {
    ok: true,
    selectedId: id,
    document: {
      nodes: [...document.nodes, node],
      edges: [
        ...document.edges.map((edge) =>
          edge.id === outgoing.id ? { ...strip(edge), target: id } : edge,
        ),
        {
          id: `${id}-next`,
          source: id,
          target: outgoing.target,
          ...(outgoing.targetPort ? { targetPort: outgoing.targetPort } : {}),
        },
      ],
    },
  };
}

export function insertSqlStep(
  document: ProjectDocument,
  afterId: string,
): GraphEditResult {
  const pre = insertPreconditions(document, afterId, 1);
  if (typeof pre === "string") return fail(pre);
  const { source, outgoing } = pre;
  const id = allocateStepId(document, "sql");
  const node: ProjectNode = {
    id,
    kind: "sql",
    label: "SQL query",
    description: "Mock fixture not selected",
    ...placed(source, 120, 96),
    sql: defaultSqlConfig(),
  };
  return {
    ok: true,
    selectedId: id,
    document: {
      nodes: [...document.nodes, node],
      edges: [
        ...document.edges.map((edge) =>
          edge.id === outgoing.id ? { ...strip(edge), target: id } : edge,
        ),
        {
          id: `${id}-next`,
          source: id,
          target: outgoing.target,
          ...(outgoing.targetPort ? { targetPort: outgoing.targetPort } : {}),
        },
      ],
    },
  };
}

export function insertJsonMapStep(
  document: ProjectDocument,
  afterId: string,
): GraphEditResult {
  const pre = insertPreconditions(document, afterId, 1);
  if (typeof pre === "string") return fail(pre);
  const { source, outgoing } = pre;
  const id = allocateStepId(document, "json_map");
  const node: ProjectNode = {
    id,
    kind: "json_map",
    label: "JSON map",
    description: "Map JSON Pointer fields",
    ...placed(source, 120, 96),
    jsonMap: defaultJsonMapConfig(),
  };
  return {
    ok: true,
    selectedId: id,
    document: {
      nodes: [...document.nodes, node],
      edges: [
        ...document.edges.map((edge) =>
          edge.id === outgoing.id ? { ...strip(edge), target: id } : edge,
        ),
        {
          id: `${id}-next`,
          source: id,
          target: outgoing.target,
          ...(outgoing.targetPort ? { targetPort: outgoing.targetPort } : {}),
        },
      ],
    },
  };
}

export function insertGraphDecision(
  document: ProjectDocument,
  afterId: string,
): GraphEditResult {
  if (parallelScope(document).has(afterId))
    return fail(
      "Decisions cannot be placed inside a parallel block. Insert one before the fork or after the join.",
    );
  const pre = insertPreconditions(document, afterId, 1);
  if (typeof pre === "string") return fail(pre);
  const { source, outgoing } = pre;
  const end = firstEnd(document);
  if (!end) return fail("The workflow needs an end step.");
  const id = allocateStepId(document, "decision");
  const http = upstream(document, afterId, "http");
  const left: ConditionOperand = http
    ? { kind: "status_code", nodeId: http.id }
    : { kind: "input", pointer: "/value" };
  const config: DecisionConfig = {
    rules: [
      {
        port: "match",
        left,
        op: "eq",
        right: http ? 200 : "yes",
      },
    ],
    defaultPort: "default",
  };
  const node: ProjectNode = {
    id,
    kind: "decision",
    label: "Route on rules",
    description: "Rules are evaluated in order; the default branch is required",
    ...placed(source, 120, 96),
    decisionConfig: config,
  };
  return {
    ok: true,
    selectedId: id,
    document: {
      nodes: [...document.nodes, node],
      edges: [
        ...document.edges.map((edge) =>
          edge.id === outgoing.id ? { ...strip(edge), target: id } : edge,
        ),
        {
          id: `${id}-match`,
          source: id,
          target: outgoing.target,
          label: "match",
        },
        { id: `${id}-default`, source: id, target: end.id, label: "default" },
      ],
    },
  };
}

function decisionNode(
  document: ProjectDocument,
  nodeId: string,
): (ProjectNode & { decisionConfig: DecisionConfig }) | undefined {
  const node = document.nodes.find((item) => item.id === nodeId);
  return node && node.kind === "decision" && node.decisionConfig
    ? (node as ProjectNode & { decisionConfig: DecisionConfig })
    : undefined;
}

function withDecision(
  document: ProjectDocument,
  nodeId: string,
  config: DecisionConfig,
  edges: DesignerEdge[] = document.edges,
): ProjectDocument {
  return {
    nodes: document.nodes.map((node) =>
      node.id === nodeId ? { ...node, decisionConfig: config } : node,
    ),
    edges,
  };
}

function relabel(
  edges: DesignerEdge[],
  nodeId: string,
  from: string,
  to: string,
): DesignerEdge[] {
  return edges.map((edge) =>
    edge.source === nodeId && edge.label === from
      ? { ...edge, label: to }
      : edge,
  );
}

export function addDecisionRule(
  document: ProjectDocument,
  nodeId: string,
): GraphEditResult {
  const node = decisionNode(document, nodeId);
  if (!node) return fail("Select a rule decision.");
  const config = node.decisionConfig;
  if (config.rules.length >= MAX_RULES)
    return fail("A decision supports at most 8 rules.");
  const end = firstEnd(document);
  if (!end) return fail("The workflow needs an end step.");
  const ports = new Set([
    ...config.rules.map((r) => r.port),
    config.defaultPort,
  ]);
  let sequence = config.rules.length + 1;
  while (ports.has(`rule_${sequence}`)) sequence += 1;
  const port = `rule_${sequence}`;
  const template = config.rules[0];
  const rule: DecisionRule = template
    ? {
        ...template,
        port,
        right: Array.isArray(template.right)
          ? [...template.right]
          : template.right,
      }
    : {
        port,
        left: { kind: "input", pointer: "/value" },
        op: "eq",
        right: "yes",
      };
  const edgeId = `${nodeId}-${port}`;
  if (document.edges.some((edge) => edge.id === edgeId))
    return fail("Could not allocate a branch id.");
  return {
    ok: true,
    selectedId: nodeId,
    document: withDecision(
      document,
      nodeId,
      { ...config, rules: [...config.rules, rule] },
      [
        ...document.edges,
        { id: edgeId, source: nodeId, target: end.id, label: port },
      ],
    ),
  };
}

export function removeDecisionRule(
  document: ProjectDocument,
  nodeId: string,
  index: number,
): GraphEditResult {
  const node = decisionNode(document, nodeId);
  if (!node) return fail("Select a rule decision.");
  const config = node.decisionConfig;
  const rule = config.rules[index];
  if (!rule) return fail("That rule no longer exists.");
  if (config.rules.length <= 1)
    return fail("A decision needs at least one rule besides its default.");
  const edge = document.edges.find(
    (item) => item.source === nodeId && item.label === rule.port,
  );
  if (
    edge &&
    !document.edges.some(
      (item) => item.id !== edge.id && item.target === edge.target,
    )
  )
    return fail(
      `Removing "${rule.port}" would leave its target step unreachable. Reroute or delete that step first.`,
    );
  return {
    ok: true,
    selectedId: nodeId,
    document: withDecision(
      document,
      nodeId,
      { ...config, rules: config.rules.filter((_, i) => i !== index) },
      document.edges.filter((item) => item.id !== edge?.id),
    ),
  };
}

export type RulePatch = Partial<
  Pick<DecisionRule, "port" | "left" | "op" | "right">
>;

export function updateDecisionRule(
  document: ProjectDocument,
  nodeId: string,
  index: number,
  patch: RulePatch,
): GraphEditResult {
  const node = decisionNode(document, nodeId);
  if (!node) return fail("Select a rule decision.");
  const config = node.decisionConfig;
  const current = config.rules[index];
  if (!current) return fail("That rule no longer exists.");
  const next: DecisionRule = { ...current, ...patch };
  if (patch.op && patch.op !== current.op && patch.right === undefined) {
    if (patch.op === "in" && !Array.isArray(next.right))
      next.right = [next.right];
    else if (patch.op !== "in" && Array.isArray(next.right))
      next.right = next.right[0] ?? "";
  }
  const rules = config.rules.map((rule, i) => (i === index ? next : rule));
  const updated = { ...config, rules };
  const problem = ruleProblem(next) ?? decisionConfigProblem(updated);
  if (problem) return fail(problem);
  return {
    ok: true,
    selectedId: nodeId,
    document: withDecision(
      document,
      nodeId,
      updated,
      next.port === current.port
        ? document.edges
        : relabel(document.edges, nodeId, current.port, next.port),
    ),
  };
}

export function setDecisionDefaultPort(
  document: ProjectDocument,
  nodeId: string,
  port: string,
): GraphEditResult {
  const node = decisionNode(document, nodeId);
  if (!node) return fail("Select a rule decision.");
  const trimmed = port.trim();
  const config = node.decisionConfig;
  const updated = { ...config, defaultPort: trimmed };
  const problem = decisionConfigProblem(updated);
  if (problem) return fail(problem);
  return {
    ok: true,
    selectedId: nodeId,
    document: withDecision(
      document,
      nodeId,
      updated,
      trimmed === config.defaultPort
        ? document.edges
        : relabel(document.edges, nodeId, config.defaultPort, trimmed),
    ),
  };
}

/** Retargets one outgoing branch; the previous target keeps at least one other incoming edge. */
export function retargetDecisionBranch(
  document: ProjectDocument,
  nodeId: string,
  port: string,
  targetId: string,
): GraphEditResult {
  const edge = document.edges.find(
    (item) => item.source === nodeId && item.label === port,
  );
  const target = document.nodes.find((item) => item.id === targetId);
  if (!edge || !target || target.kind === "start" || targetId === nodeId)
    return fail("Choose an existing step other than the start.");
  if (parallelScope(document).has(targetId) || target.kind === "join")
    return fail("Branches cannot jump into a parallel block.");
  if (
    !document.edges.some(
      (item) => item.id !== edge.id && item.target === edge.target,
    ) &&
    edge.target !== targetId
  )
    return fail(
      "Rerouting would leave the previous target step unreachable. Delete or reconnect it first.",
    );
  return {
    ok: true,
    selectedId: nodeId,
    document: {
      nodes: document.nodes,
      edges: document.edges.map((item) =>
        item.id === edge.id ? { ...strip(item), target: targetId } : item,
      ),
    },
  };
}

export function setHttpConfig(
  document: ProjectDocument,
  nodeId: string,
  config: HttpNodeConfig,
): GraphEditResult {
  const node = document.nodes.find((item) => item.id === nodeId);
  if (!node || node.kind !== "http") return fail("Select an HTTP step.");
  const problem = httpConfigProblem(config);
  if (problem) return fail(problem);
  return {
    ok: true,
    selectedId: nodeId,
    document: {
      nodes: document.nodes.map((item) =>
        item.id === nodeId ? { ...item, http: { ...config } } : item,
      ),
      edges: document.edges,
    },
  };
}

export function setSqlConfig(
  document: ProjectDocument,
  nodeId: string,
  config: SqlNodeConfig,
): GraphEditResult {
  const node = document.nodes.find((item) => item.id === nodeId);
  if (!node || node.kind !== "sql") return fail("Select a SQL Query step.");
  const problem = sqlConfigProblem(config);
  if (problem) return fail(problem);
  return {
    ok: true,
    selectedId: nodeId,
    document: {
      nodes: document.nodes.map((item) =>
        item.id === nodeId ? { ...item, sql: { ...config } } : item,
      ),
      edges: document.edges,
    },
  };
}

export function setJsonMapConfig(
  document: ProjectDocument,
  nodeId: string,
  config: JsonMapNodeConfig,
): GraphEditResult {
  const node = document.nodes.find((item) => item.id === nodeId);
  if (!node || node.kind !== "json_map") return fail("Select a JSON map step.");
  const problem = jsonMapConfigProblem(config);
  if (problem) return fail(problem);
  return {
    ok: true,
    selectedId: nodeId,
    document: {
      nodes: document.nodes.map((item) =>
        item.id === nodeId
          ? {
              ...item,
              jsonMap: {
                fixtureDigest: config.fixtureDigest,
                source: { ...config.source },
                mappings: config.mappings.map((mapping) => ({ ...mapping })),
              },
            }
          : item,
      ),
      edges: document.edges,
    },
  };
}

export function setApprovalOnReject(
  document: ProjectDocument,
  nodeId: string,
  onReject: ApprovalOnReject,
): GraphEditResult {
  const node = document.nodes.find((item) => item.id === nodeId);
  if (!node || node.kind !== "approval") return fail("Select an approval.");
  if (onReject !== "fail" && onReject !== "continue")
    return fail("Choose fail or continue.");
  return {
    ok: true,
    selectedId: nodeId,
    document: {
      nodes: document.nodes.map((item) =>
        item.id === nodeId ? { ...item, onReject } : item,
      ),
      edges: document.edges,
    },
  };
}

/** Replace managed-task `human_task.user_ids` on an approval (1–16 identifiers). */
export function setApprovalAssignees(
  document: ProjectDocument,
  nodeId: string,
  userIds: string[],
): GraphEditResult {
  const node = document.nodes.find((item) => item.id === nodeId);
  if (!node || node.kind !== "approval") return fail("Select an approval.");
  if (
    userIds.length < 1 ||
    userIds.length > 16 ||
    !userIds.every(isIdentifier) ||
    new Set(userIds).size !== userIds.length
  )
    return fail(
      "Enter 1 to 16 distinct assignee user ids (letters, digits, dot, dash or underscore).",
    );
  return {
    ok: true,
    selectedId: nodeId,
    document: {
      nodes: document.nodes.map((item) =>
        item.id === nodeId
          ? {
              ...item,
              assigneeUserIds: [...userIds],
              description:
                item.description === "Approvers not configured" ||
                item.description.startsWith("Assigned to ")
                  ? `Assigned to ${userIds.join(", ")}`
                  : item.description,
            }
          : item,
      ),
      edges: document.edges,
    },
  };
}

export function insertParallelBlock(
  document: ProjectDocument,
  afterId: string,
): GraphEditResult {
  if (parallelScope(document).has(afterId))
    return fail("Parallel blocks cannot be nested.");
  const pre = insertPreconditions(document, afterId, 4);
  if (typeof pre === "string") return fail(pre);
  const { source, outgoing } = pre;
  const base = (kind: ProjectNode["kind"], nodes: ProjectNode[]) =>
    allocateStepId({ nodes, edges: document.edges }, kind as "http");
  const nodes: ProjectNode[] = [...document.nodes];
  const forkId = base("parallel", nodes);
  nodes.push({
    id: forkId,
    kind: "parallel",
    label: "Fork",
    description: "Runs each branch in parallel",
    ...placed(source, 0, 110),
  });
  const joinId = base("join", nodes);
  nodes.push({
    id: joinId,
    kind: "join",
    label: "Join",
    description: "Waits for every branch",
    ...placed(source, 0, 350),
  });
  const approvalId = base("approval", nodes);
  nodes.push({
    id: approvalId,
    kind: "approval",
    label: "Branch approval",
    description: "Approvers not configured",
    ...placed(source, -130, 230),
    onReject: "fail",
  });
  const httpId = base("http", nodes);
  nodes.push({
    id: httpId,
    kind: "http",
    label: "Branch HTTP request",
    description: "Mock fixture not selected",
    ...placed(source, 130, 230),
    http: defaultHttpConfig(),
  });
  return {
    ok: true,
    selectedId: forkId,
    document: {
      nodes,
      edges: [
        ...document.edges.map((edge) =>
          edge.id === outgoing.id ? { ...strip(edge), target: forkId } : edge,
        ),
        {
          id: `${forkId}-branch_1`,
          source: forkId,
          target: approvalId,
          label: "branch_1",
        },
        {
          id: `${forkId}-branch_2`,
          source: forkId,
          target: httpId,
          label: "branch_2",
        },
        {
          id: `${approvalId}-next`,
          source: approvalId,
          target: joinId,
          targetPort: "branch_1",
        },
        {
          id: `${httpId}-next`,
          source: httpId,
          target: joinId,
          targetPort: "branch_2",
        },
        {
          id: `${joinId}-next`,
          source: joinId,
          target: outgoing.target,
          ...(outgoing.targetPort ? { targetPort: outgoing.targetPort } : {}),
        },
      ],
    },
  };
}

function regionOf(
  document: ProjectDocument,
  forkId: string,
): (ParallelRegion & { joinId: string }) | undefined {
  const region = parallelRegions(document).find(
    (item) => item.forkId === forkId,
  );
  return region && region.joinId
    ? (region as ParallelRegion & { joinId: string })
    : undefined;
}

export function addParallelBranch(
  document: ProjectDocument,
  forkId: string,
): GraphEditResult {
  const region = regionOf(document, forkId);
  if (!region) return fail("Select a fork that is paired with a join.");
  if (region.branches.length >= MAX_BRANCHES)
    return fail("A fork supports at most 8 branches.");
  if (document.nodes.length >= NODE_LIMIT)
    return fail("This workflow already has the maximum number of steps.");
  const fork = document.nodes.find((node) => node.id === forkId)!;
  const number =
    Math.max(0, ...region.branches.map((b) => branchNumber(b.port))) + 1;
  const port = `branch_${number}`;
  const id = allocateStepId(document, "http");
  const lastY = Math.max(
    ...region.branches.flatMap((b) =>
      b.nodeIds.map((n) => document.nodes.find((x) => x.id === n)?.y ?? fork.y),
    ),
  );
  const node: ProjectNode = {
    id,
    kind: "http",
    label: "Branch HTTP request",
    description: "Mock fixture not selected",
    x: clamp(fork.x + 130 + (number - 2) * 120, 80, 1090),
    y: clamp(lastY, 40, 740),
    http: defaultHttpConfig(),
  };
  return {
    ok: true,
    selectedId: id,
    document: {
      nodes: [...document.nodes, node],
      edges: [
        ...document.edges,
        { id: `${forkId}-${port}`, source: forkId, target: id, label: port },
        {
          id: `${id}-next`,
          source: id,
          target: region.joinId,
          targetPort: port,
        },
      ],
    },
  };
}

export function removeParallelBranch(
  document: ProjectDocument,
  forkId: string,
  port: string,
): GraphEditResult {
  const region = regionOf(document, forkId);
  if (!region) return fail("Select a fork that is paired with a join.");
  if (region.branches.length <= MIN_BRANCHES)
    return fail("A fork needs at least 2 branches.");
  const branch = region.branches.find((item) => item.port === port);
  if (!branch) return fail("That branch no longer exists.");
  const removed = new Set(branch.nodeIds);
  const remaining = region.branches
    .filter((item) => item.port !== port)
    .map((item) => item.port);
  const renumber = new Map(
    remaining.map((value, index) => [value, `branch_${index + 1}`]),
  );
  const edges = document.edges
    .filter(
      (edge) =>
        !removed.has(edge.source) &&
        !removed.has(edge.target) &&
        !(edge.source === forkId && edge.label === port),
    )
    .map((edge) => {
      if (edge.source === forkId && edge.label && renumber.has(edge.label))
        return { ...edge, label: renumber.get(edge.label)! };
      if (
        edge.target === region.joinId &&
        edge.targetPort &&
        renumber.has(edge.targetPort)
      )
        return { ...edge, targetPort: renumber.get(edge.targetPort)! };
      return edge;
    });
  return {
    ok: true,
    selectedId: forkId,
    document: {
      nodes: document.nodes.filter((node) => !removed.has(node.id)),
      edges,
    },
  };
}

export function isBranchPort(port: string): boolean {
  return BRANCH_PORT.test(port) && isIdentifier(port);
}
