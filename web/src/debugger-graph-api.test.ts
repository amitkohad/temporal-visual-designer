import { afterEach, describe, expect, it, vi } from "vitest";
import { createDebuggerClient, parseFrontier } from "./debugger-api";
import { ProjectApiError } from "./project-api";
import api from "../../nexusflow/tests/fixtures/mvp_slice/api_responses.json";
import golden from "../../nexusflow/tests/fixtures/mvp_slice/expected_debug_events.json";

// graph.v1 debugger wire parsing (DB-T03b) against the golden mocked API samples.
const connection = {
  organizationId: "local-demo",
  environmentId: "dev",
  token: "ui-private-token",
};
const session = api.debug_status.session;
const sid = session.session_id;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function clientFor(...bodies: unknown[]) {
  const fetcher = vi.fn();
  for (const body of bodies) fetcher.mockResolvedValueOnce(jsonResponse(body));
  return { fetcher, client: createDebuggerClient(connection, fetcher) };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("graph.v1 debugger client", () => {
  it("sends runtime_version only when graph.v1 is chosen", async () => {
    const { fetcher, client } = clientFor(session, session);
    const base = {
      operation_id: "op-1",
      source_revision: 1,
      workflow_id: "mvp-slice",
      configuration_revision: "local-v1",
      mode: "real" as const,
    };
    await client.startSession("mvp-slice", {
      ...base,
      runtime_version: "graph.v1",
    });
    await client.startSession("mvp-slice", base);
    const [graphBody, proofBody] = fetcher.mock.calls.map((call) =>
      JSON.parse(call[1].body as string),
    );
    expect(graphBody.runtime_version).toBe("graph.v1");
    expect(proofBody).not.toHaveProperty("runtime_version");
  });

  it("parses status frontier, reconnect frontier and branch/port events", async () => {
    const reconnect = {
      session_id: sid,
      snapshot: api.debug_status.snapshot,
      breakpoints: [],
      earliest_sequence: 1,
      latest_sequence: 20,
      next_after: 20,
      frontier: api.debug_status.frontier,
    };
    const { fetcher, client } = clientFor(
      api.debug_status,
      reconnect,
      api.debug_events_page_1,
    );
    const status = await client.getStatus("mvp-slice", sid);
    expect(status.frontier).toEqual(api.debug_status.frontier);
    expect((await client.reconnect("mvp-slice", sid)).frontier).toEqual(
      api.debug_status.frontier,
    );
    const page = await client.listEvents("mvp-slice", sid, 0, 25);
    expect(page.events).toEqual(golden.events.slice(0, 25));
    expect(page.events.find((e) => e.kind === "decision_routed")?.port).toBe(
      "review",
    );
    expect(fetcher.mock.calls[2][0]).toContain(`/debug-sessions/${sid}/events`);
  });

  it("reads the decision route from the route inspection path", async () => {
    const { fetcher, client } = clientFor(api.route_inspection);
    expect(await client.inspectRoute("mvp-slice", sid, "route")).toEqual(
      api.route_inspection,
    );
    expect(fetcher.mock.calls[0][0]).toBe(
      `/api/v1/organizations/local-demo/environments/dev/projects/mvp-slice/debug-sessions/${sid}/steps/route/route`,
    );
  });

  it.each([
    { ...api.route_inspection, node_id: "fetch" },
    { ...api.route_inspection, rule_index: 9 },
    { ...api.route_inspection, rule_index: -1 },
    { ...api.route_inspection, port: "" },
  ])("rejects an inconsistent route %#", async (body) => {
    const { client } = clientFor(body);
    await expect(
      client.inspectRoute("mvp-slice", sid, "route"),
    ).rejects.toEqual(new ProjectApiError("invalid_response"));
  });

  it.each([
    { ...api.debug_status.frontier, queued: ["audit", "approve"] },
    { ...api.debug_status.frontier, next_node_id: "approve" },
    { ...api.debug_status.frontier, order: "insertion" },
    { ...api.debug_status.frontier, in_flight: ["audit"] },
    { ...api.debug_status.frontier, extra: true },
  ])("rejects a frontier the serialized order cannot produce %#", (value) => {
    expect(() => parseFrontier(value)).toThrow();
  });

  it("rejects a frontier that disagrees with the snapshot position", async () => {
    const { client } = clientFor({
      ...api.debug_status,
      snapshot: { ...api.debug_status.snapshot, node_id: "fetch" },
    });
    await expect(client.getStatus("mvp-slice", sid)).rejects.toEqual(
      new ProjectApiError("invalid_response"),
    );
  });

  it("rejects malformed graph event metadata", async () => {
    const bad = {
      ...api.debug_events_page_1,
      events: [{ ...golden.events[0], branch_path: ["a", "b"] }],
    };
    const { client } = clientFor(bad);
    await expect(client.listEvents("mvp-slice", sid, 0, 25)).rejects.toEqual(
      new ProjectApiError("invalid_response"),
    );
  });
});
