import { afterEach, describe, expect, it, vi } from "vitest";
import { BindingApiError, createBindingClient } from "./binding-api";
import type { ProjectConnection } from "./project-api";

const connection: ProjectConnection = {
  organizationId: "acme",
  environmentId: "uat",
  token: "private.jwt.token",
};
const digest =
  "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const metadata = {
  project_id: "welcome",
  binding_revision: "uat-bind-v1",
  revision: 1,
  bindings_digest: digest,
  actor_id: "admin",
  created_at: "2026-11-15T00:00:00Z",
};
const write = {
  connections: [
    {
      declaration_name: "approvals-http",
      connector_kind: "http" as const,
      connection_id: "uat-approvals",
      connection_revision: "v1",
      secret_reference: "kv-bearer",
    },
  ],
};
const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json" },
  });

afterEach(() => {
  vi.restoreAllMocks();
});

describe("binding API critical path", () => {
  it("puts, gets, and lists metadata with private Authorization headers", async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(json(metadata, 201))
      .mockResolvedValueOnce(json(metadata))
      .mockResolvedValueOnce(
        json({ items: [metadata], next_before_revision: null }),
      );
    const client = createBindingClient(connection, fetch);

    expect(await client.putBinding("welcome", "uat-bind-v1", write)).toEqual(
      metadata,
    );
    expect(await client.getBinding("welcome", "uat-bind-v1")).toEqual(metadata);
    expect(await client.listBindings("welcome", 50)).toEqual({
      items: [metadata],
      next_before_revision: null,
    });

    const calls = fetch.mock.calls;
    expect(String(calls[0][0])).toContain(
      "/organizations/acme/environments/uat/projects/welcome/bindings/uat-bind-v1",
    );
    expect(calls[0][1]?.method).toBe("PUT");
    expect(calls[0][1]?.headers).toMatchObject({
      Authorization: "Bearer private.jwt.token",
      "Content-Type": "application/json",
    });
    expect(String(calls[0][0])).not.toContain("private.jwt.token");
    expect(calls[0][1]?.body).toBe(JSON.stringify(write));
    expect(calls[1][1]?.method).toBe("GET");
    expect(String(calls[2][0])).toContain("bindings?limit=50");
  });

  it("maps forbidden and unavailable without leaking response bodies", async () => {
    const forbidden = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(new Response("secret-denial", { status: 403 }));
    await expect(
      createBindingClient(connection, forbidden).listBindings("welcome"),
    ).rejects.toMatchObject({
      code: "forbidden",
    } satisfies Partial<BindingApiError>);

    const unavailable = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(new Response("provider", { status: 503 }));
    await expect(
      createBindingClient(connection, unavailable).getBinding(
        "welcome",
        "uat-bind-v1",
      ),
    ).rejects.toMatchObject({
      code: "unavailable",
    } satisfies Partial<BindingApiError>);
  });
});
