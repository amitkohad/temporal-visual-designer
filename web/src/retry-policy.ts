/**
 * Activity retry policy attach helpers (TVD-17).
 *
 * Product choice: Retry is a configure/attach pattern on a selected HTTP
 * activity — not a wrapper node and not a Temporal RegisterActivity entry.
 * Wire shape is Node.policy / ExecutionPolicy (ADR shared contracts).
 */
import type {
  ActivityRetryPolicy,
  ProjectDocument,
  ProjectNode,
} from "./model";
import type { JsonObject } from "./project-api";
import type { GraphEditResult } from "./workflow-edit-graph";

export type { ActivityRetryPolicy };

/** ADR 0073 / descriptor-pinned HTTP policy under graph.v1. */
export const DESCRIPTOR_RETRY_POLICY: ActivityRetryPolicy = {
  timeoutSeconds: 30,
  maximumAttempts: 1,
  initialIntervalSeconds: 1,
  backoffCoefficient: 2,
  maximumIntervalSeconds: null,
  nonRetryableErrorTypes: [],
};

const ERROR_TYPE = /^[A-Za-z0-9_.-]+$/;

export function defaultRetryPolicy(): ActivityRetryPolicy {
  return { ...DESCRIPTOR_RETRY_POLICY, nonRetryableErrorTypes: [] };
}

export function isDescriptorRetryPolicy(policy: ActivityRetryPolicy): boolean {
  return (
    policy.timeoutSeconds === DESCRIPTOR_RETRY_POLICY.timeoutSeconds &&
    policy.maximumAttempts === DESCRIPTOR_RETRY_POLICY.maximumAttempts &&
    policy.initialIntervalSeconds ===
      DESCRIPTOR_RETRY_POLICY.initialIntervalSeconds &&
    policy.backoffCoefficient === DESCRIPTOR_RETRY_POLICY.backoffCoefficient &&
    policy.maximumIntervalSeconds ===
      DESCRIPTOR_RETRY_POLICY.maximumIntervalSeconds &&
    policy.nonRetryableErrorTypes.length === 0
  );
}

export function retryPolicyProblem(policy: ActivityRetryPolicy): string | null {
  if (
    !Number.isInteger(policy.timeoutSeconds) ||
    policy.timeoutSeconds < 1 ||
    policy.timeoutSeconds > 86400
  ) {
    return "Timeout must be an integer between 1 and 86400 seconds.";
  }
  if (
    !Number.isInteger(policy.maximumAttempts) ||
    policy.maximumAttempts < 1 ||
    policy.maximumAttempts > 100
  ) {
    return "Maximum attempts must be an integer between 1 and 100.";
  }
  if (
    typeof policy.initialIntervalSeconds !== "number" ||
    !Number.isFinite(policy.initialIntervalSeconds) ||
    policy.initialIntervalSeconds <= 0 ||
    policy.initialIntervalSeconds > 3600
  ) {
    return "Initial interval must be a finite number of seconds between 0 (exclusive) and 3600.";
  }
  if (
    typeof policy.backoffCoefficient !== "number" ||
    !Number.isFinite(policy.backoffCoefficient) ||
    policy.backoffCoefficient < 1 ||
    policy.backoffCoefficient > 100
  ) {
    return "Backoff coefficient must be a finite number between 1 and 100.";
  }
  if (policy.maximumIntervalSeconds !== null) {
    if (
      typeof policy.maximumIntervalSeconds !== "number" ||
      !Number.isFinite(policy.maximumIntervalSeconds) ||
      policy.maximumIntervalSeconds <= 0 ||
      policy.maximumIntervalSeconds > 86400
    ) {
      return "Maximum interval must be empty or a finite number of seconds up to 86400.";
    }
    if (
      policy.maximumAttempts > 1 &&
      policy.maximumIntervalSeconds < policy.initialIntervalSeconds
    ) {
      return "Maximum interval must be at least the initial interval when attempts are greater than 1.";
    }
  }
  if (policy.nonRetryableErrorTypes.length > 32) {
    return "At most 32 non-retryable error types are allowed.";
  }
  for (const name of policy.nonRetryableErrorTypes) {
    if (
      typeof name !== "string" ||
      name.length < 1 ||
      name.length > 128 ||
      !ERROR_TYPE.test(name)
    ) {
      return "Non-retryable error types must be identifiers (letters, digits, _ . -), 1–128 characters.";
    }
  }
  if (
    new Set(policy.nonRetryableErrorTypes).size !==
    policy.nonRetryableErrorTypes.length
  ) {
    return "Non-retryable error types must be unique.";
  }
  return null;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Parse wire `policy` with Temporal-compatible defaults for missing backoff fields. */
export function parseRetryPolicy(value: unknown): ActivityRetryPolicy {
  if (!isObject(value)) return defaultRetryPolicy();
  const timeout = value.timeout_seconds;
  const attempts = value.maximum_attempts;
  if (
    typeof timeout !== "number" ||
    !Number.isInteger(timeout) ||
    typeof attempts !== "number" ||
    !Number.isInteger(attempts)
  ) {
    throw new Error();
  }
  const initial =
    value.initial_interval_seconds === undefined
      ? 1
      : value.initial_interval_seconds;
  const backoff =
    value.backoff_coefficient === undefined ? 2 : value.backoff_coefficient;
  const maximumInterval =
    value.maximum_interval_seconds === undefined
      ? null
      : value.maximum_interval_seconds;
  const types = value.non_retryable_error_types;
  const nonRetryable = Array.isArray(types)
    ? types.map((item) => {
        if (typeof item !== "string") throw new Error();
        return item;
      })
    : [];
  const policy: ActivityRetryPolicy = {
    timeoutSeconds: timeout,
    maximumAttempts: attempts,
    initialIntervalSeconds: typeof initial === "number" ? initial : 1,
    backoffCoefficient: typeof backoff === "number" ? backoff : 2,
    maximumIntervalSeconds:
      maximumInterval === null || typeof maximumInterval === "number"
        ? maximumInterval
        : null,
    nonRetryableErrorTypes: nonRetryable,
  };
  if (retryPolicyProblem(policy)) throw new Error();
  return policy;
}

/** Wire `Node.policy` with SDK defaults omitted (matches Pydantic exclude_defaults). */
export function retryPolicyWire(policy: ActivityRetryPolicy): {
  timeout_seconds: number;
  maximum_attempts: number;
  initial_interval_seconds?: number;
  backoff_coefficient?: number;
  maximum_interval_seconds?: number;
  non_retryable_error_types?: string[];
} {
  const wire: {
    timeout_seconds: number;
    maximum_attempts: number;
    initial_interval_seconds?: number;
    backoff_coefficient?: number;
    maximum_interval_seconds?: number;
    non_retryable_error_types?: string[];
  } = {
    timeout_seconds: policy.timeoutSeconds,
    maximum_attempts: policy.maximumAttempts,
  };
  if (
    policy.initialIntervalSeconds !==
    DESCRIPTOR_RETRY_POLICY.initialIntervalSeconds
  ) {
    wire.initial_interval_seconds = policy.initialIntervalSeconds;
  }
  if (
    policy.backoffCoefficient !== DESCRIPTOR_RETRY_POLICY.backoffCoefficient
  ) {
    wire.backoff_coefficient = policy.backoffCoefficient;
  }
  if (policy.maximumIntervalSeconds !== null) {
    wire.maximum_interval_seconds = policy.maximumIntervalSeconds;
  }
  if (policy.nonRetryableErrorTypes.length > 0) {
    wire.non_retryable_error_types = [...policy.nonRetryableErrorTypes];
  }
  return wire;
}

/** True when compact wire equals an existing wire policy object (key/value). */
export function sameRetryPolicyWire(
  left: ReturnType<typeof retryPolicyWire>,
  right: unknown,
): boolean {
  if (!isObject(right)) return false;
  const authored: Record<string, unknown> = { ...left };
  const keys = new Set([...Object.keys(authored), ...Object.keys(right)]);
  for (const key of keys) {
    const a = authored[key];
    const b = right[key];
    if (Array.isArray(a) || Array.isArray(b)) {
      if (
        !Array.isArray(a) ||
        !Array.isArray(b) ||
        a.length !== b.length ||
        a.some((item, index) => item !== b[index])
      ) {
        return false;
      }
      continue;
    }
    if (a !== b) return false;
  }
  return true;
}

export function nodeRetryPolicy(node: ProjectNode): ActivityRetryPolicy {
  return node.policy ? { ...node.policy } : defaultRetryPolicy();
}

/** Attach / update retry policy on a selected HTTP activity node. */
export function setActivityRetryPolicy(
  document: ProjectDocument,
  nodeId: string,
  policy: ActivityRetryPolicy,
  options: { graphRuntime: boolean },
): GraphEditResult {
  const node = document.nodes.find((item) => item.id === nodeId);
  if (!node || node.kind !== "http") {
    return {
      ok: false,
      message: "Select an HTTP activity step to attach a retry policy.",
    };
  }
  const problem = retryPolicyProblem(policy);
  if (problem) return { ok: false, message: problem };
  if (options.graphRuntime && !isDescriptorRetryPolicy(policy)) {
    return {
      ok: false,
      message:
        "graph.v1 pins HTTP activity policy to timeout 30s / 1 attempt (ADR 0073). Remove Decision, parallel, and join to author a custom retry policy on proof.v1.",
    };
  }
  return {
    ok: true,
    selectedId: nodeId,
    document: {
      nodes: document.nodes.map((item) =>
        item.id === nodeId ? { ...item, policy: { ...policy } } : item,
      ),
      edges: document.edges,
    },
  };
}
