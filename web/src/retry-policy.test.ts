import { describe, expect, it } from "vitest";
import type { ProjectDocument } from "./model";
import {
  DESCRIPTOR_RETRY_POLICY,
  isDescriptorRetryPolicy,
  parseRetryPolicy,
  retryPolicyProblem,
  retryPolicyWire,
  setActivityRetryPolicy,
} from "./retry-policy";

function httpDoc(): ProjectDocument {
  return {
    nodes: [
      {
        id: "start",
        kind: "start",
        label: "Start",
        description: "",
        x: 0,
        y: 0,
      },
      {
        id: "http-1",
        kind: "http",
        label: "HTTP",
        description: "",
        x: 0,
        y: 0,
        http: {
          connectionId: "c",
          connectionRevision: "r",
          fixtureDigest: `sha256:${"a".repeat(64)}`,
          method: "GET",
          path: "/",
          jsonBody: null,
        },
        policy: { ...DESCRIPTOR_RETRY_POLICY },
      },
      {
        id: "end",
        kind: "end",
        label: "End",
        description: "",
        x: 0,
        y: 0,
      },
    ],
    edges: [
      { id: "e0", source: "start", target: "http-1" },
      { id: "e1", source: "http-1", target: "end" },
    ],
  };
}

describe("retry policy attach helpers", () => {
  it("parses wire policy with Temporal-compatible defaults", () => {
    expect(parseRetryPolicy({ timeout_seconds: 15, maximum_attempts: 3 })).toEqual(
      {
        timeoutSeconds: 15,
        maximumAttempts: 3,
        initialIntervalSeconds: 1,
        backoffCoefficient: 2,
        maximumIntervalSeconds: null,
        nonRetryableErrorTypes: [],
      },
    );
    expect(
      parseRetryPolicy({
        timeout_seconds: 30,
        maximum_attempts: 2,
        initial_interval_seconds: 0.5,
        backoff_coefficient: 1.5,
        maximum_interval_seconds: 10,
        non_retryable_error_types: ["ApplicationError"],
      }),
    ).toMatchObject({
      initialIntervalSeconds: 0.5,
      backoffCoefficient: 1.5,
      maximumIntervalSeconds: 10,
      nonRetryableErrorTypes: ["ApplicationError"],
    });
  });

  it("rejects invalid authored values", () => {
    expect(
      retryPolicyProblem({ ...DESCRIPTOR_RETRY_POLICY, maximumAttempts: 0 }),
    ).toMatch(/attempts/i);
    expect(
      retryPolicyProblem({
        ...DESCRIPTOR_RETRY_POLICY,
        nonRetryableErrorTypes: ["bad type"],
      }),
    ).toMatch(/identifier/i);
    expect(
      retryPolicyProblem({
        ...DESCRIPTOR_RETRY_POLICY,
        maximumAttempts: 3,
        initialIntervalSeconds: 5,
        maximumIntervalSeconds: 1,
      }),
    ).toMatch(/maximum interval/i);
  });

  it("attaches policy to an HTTP activity on proof.v1", () => {
    const next = setActivityRetryPolicy(
      httpDoc(),
      "http-1",
      {
        ...DESCRIPTOR_RETRY_POLICY,
        maximumAttempts: 4,
        backoffCoefficient: 1.5,
        nonRetryableErrorTypes: ["ValidationError"],
      },
      { graphRuntime: false },
    );
    expect(next.ok).toBe(true);
    if (!next.ok) return;
    expect(next.document.nodes.find((n) => n.id === "http-1")?.policy).toEqual({
      ...DESCRIPTOR_RETRY_POLICY,
      maximumAttempts: 4,
      backoffCoefficient: 1.5,
      nonRetryableErrorTypes: ["ValidationError"],
    });
    expect(retryPolicyWire(next.document.nodes[1]!.policy!)).toEqual({
      timeout_seconds: 30,
      maximum_attempts: 4,
      backoff_coefficient: 1.5,
      non_retryable_error_types: ["ValidationError"],
    });
    expect(retryPolicyWire(DESCRIPTOR_RETRY_POLICY)).toEqual({
      timeout_seconds: 30,
      maximum_attempts: 1,
    });
  });

  it("omits Temporal SDK defaults from wire policy", () => {
    expect(retryPolicyWire(DESCRIPTOR_RETRY_POLICY)).toEqual({
      timeout_seconds: 30,
      maximum_attempts: 1,
    });
  });

  it("blocks non-descriptor policy under graph.v1", () => {
    const result = setActivityRetryPolicy(
      httpDoc(),
      "http-1",
      { ...DESCRIPTOR_RETRY_POLICY, maximumAttempts: 3 },
      { graphRuntime: true },
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.message).toMatch(/graph\.v1/i);
    expect(isDescriptorRetryPolicy(DESCRIPTOR_RETRY_POLICY)).toBe(true);
  });
});
