import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ConfigurationApiError,
  createConfigurationClient,
} from "./configuration-api";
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
  configuration_revision: "uat-config-v1",
  revision: 1,
  values_digest: digest,
  actor_id: "admin",
  created_at: "2026-11-15T00:00:00Z",
};
const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json" },
  });

afterEach(() => {
  vi.restoreAllMocks();
});

describe("configuration API critical path", () => {
  it("puts, gets, and lists metadata with private Authorization headers", async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(json(metadata, 201))
      .mockResolvedValueOnce(json(metadata))
      .mockResolvedValueOnce(
        json({ items: [metadata], next_before_revision: null }),
      );
    const client = createConfigurationClient(connection, fetch);

    expect(
      await client.putConfiguration("welcome", "uat-config-v1", {
        approval_region: "west",
      }),
    ).toEqual(metadata);
    expect(await client.getConfiguration("welcome", "uat-config-v1")).toEqual(
      metadata,
    );
    expect(await client.listConfigurations("welcome", 50)).toEqual({
      items: [metadata],
      next_before_revision: null,
    });

    const calls = fetch.mock.calls;
    expect(String(calls[0][0])).toContain(
      "/organizations/acme/environments/uat/projects/welcome/configurations/uat-config-v1",
    );
    expect(calls[0][1]?.method).toBe("PUT");
    expect(calls[0][1]?.headers).toMatchObject({
      Authorization: "Bearer private.jwt.token",
      "Content-Type": "application/json",
    });
    expect(String(calls[0][0])).not.toContain("private.jwt.token");
    expect(calls[0][1]?.body).toBe(
      JSON.stringify({ values: { approval_region: "west" } }),
    );
    expect(calls[1][1]?.method).toBe("GET");
    expect(String(calls[2][0])).toContain("configurations?limit=50");
  });

  it("maps forbidden and unavailable without leaking response bodies", async () => {
    const forbidden = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(new Response("secret-denial", { status: 403 }));
    await expect(
      createConfigurationClient(connection, forbidden).listConfigurations(
        "welcome",
      ),
    ).rejects.toMatchObject({
      code: "forbidden",
    } satisfies Partial<ConfigurationApiError>);

    const unavailable = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(new Response("provider", { status: 503 }));
    await expect(
      createConfigurationClient(connection, unavailable).getConfiguration(
        "welcome",
        "local-v1",
      ),
    ).rejects.toMatchObject({
      code: "unavailable",
    } satisfies Partial<ConfigurationApiError>);
  });
});
