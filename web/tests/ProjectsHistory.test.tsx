import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import Projects from "../src/Projects";
import { templateList } from "./project-fixtures";
import type { JsonObject, ProjectRevision } from "../src/project-api";

const TOKEN = "history-acceptance-token-do-not-persist";

function response(value: unknown, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function linearContent(): JsonObject {
  return {
    schema_version: "0.1",
    forms: [],
    activity_refs: [],
    connections: [
      {
        connection_id: "hr-api",
        connector_type: "http",
        configuration_schema: { type: "object" },
      },
    ],
    configuration_schema: { type: "object" },
    tests: [],
    workflows: [
      {
        schema_version: "0.1",
        workflow_id: "flow",
        input_schema: { type: "object" },
        output_schema: { type: "object" },
        start_definitions: [
          { start_id: "manual", node_id: "start", kind: "manual" },
        ],
        nodes: [
          {
            node_id: "start",
            kind: "start",
            named_ports: { inputs: [], outputs: ["out"] },
            input_mapping: {},
          },
          {
            node_id: "end",
            kind: "end",
            named_ports: { inputs: ["in"], outputs: [] },
            input_mapping: {},
          },
        ],
        edges: [
          {
            source_node_id: "start",
            source_port: "out",
            target_node_id: "end",
            target_port: "in",
          },
        ],
        error_routes: [],
      },
    ],
  };
}

type Store = { projectId: string; revision: number; content: JsonObject };

function revisionOf(store: Store): ProjectRevision {
  return {
    project_id: store.projectId,
    revision: store.revision,
    parent_revision: store.revision === 1 ? null : store.revision - 1,
    summary: "stored",
    author_id: "author-oid",
    created_at: "2026-11-10T09:00:00Z",
    content: store.content,
  };
}

function server(store: Store) {
  const fetcher = vi.fn<typeof fetch>(async (url, init) => {
    const path = String(url);
    if (path.includes("/project-templates")) return response(templateList());
    if (path.includes("/mock-fixtures"))
      return response({
        items: [],
        next_after_connection_id: null,
        next_after_connection_revision: null,
      });
    if (path.includes("/validation")) return response([]);
    if (path.includes("?"))
      return response([
        {
          scope: { organization_id: "acme", environment_id: "dev" },
          project_id: store.projectId,
          name: "History project",
          head_revision: store.revision,
        },
      ]);
    if (init?.method === "PUT") {
      const body = JSON.parse(String(init.body));
      store.revision += 1;
      store.content = body.content;
      return response(revisionOf(store));
    }
    return response(revisionOf(store));
  });
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
}

async function open(store: Store, select: string) {
  const user = userEvent.setup();
  await user.type(screen.getByLabelText("Organization ID"), "acme");
  const environment = screen.getByLabelText("Environment ID");
  await user.clear(environment);
  await user.type(environment, "dev");
  await user.type(screen.getByLabelText("Access token"), TOKEN);
  await user.click(screen.getByRole("button", { name: "Connect" }));
  await user.click(
    await screen.findByRole("button", { name: `Open ${store.projectId}` }),
  );
  await screen.findAllByRole("button", { name: `Select ${select}` });
  await user.click(
    screen.getAllByRole("button", { name: `Select ${select}` })[0],
  );
  return user;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Projects canvas undo/redo (TVD-35)", () => {
  it("undoes insert and delete through one editor history, then clears past on save", async () => {
    const store: Store = {
      projectId: "flow",
      revision: 1,
      content: linearContent(),
    };
    server(store);
    render(<Projects onClose={vi.fn()} />);
    const user = await open(store, "start");

    const undo = screen.getByRole("button", { name: "Undo" });
    expect(undo).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Insert HTTP step" }));
    await screen.findByRole("form", { name: "HTTP step settings" });
    expect(undo).toBeEnabled();
    await screen.findAllByRole("button", { name: "Select HTTP request" });

    await user.click(undo);
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Select HTTP request" }),
      ).not.toBeInTheDocument(),
    );
    expect(undo).toBeDisabled();
    expect(screen.getByRole("button", { name: "Redo" })).toBeEnabled();

    await user.click(screen.getByRole("button", { name: "Redo" }));
    await screen.findAllByRole("button", { name: "Select HTTP request" });
    await user.click(
      screen.getAllByRole("button", { name: "Select HTTP request" })[0],
    );
    await screen.findByRole("form", { name: "HTTP step settings" });

    await user.click(screen.getByRole("button", { name: "Delete step" }));
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Select HTTP request" }),
      ).not.toBeInTheDocument(),
    );

    await user.click(screen.getByRole("button", { name: "Undo" }));
    await screen.findAllByRole("button", { name: "Select HTTP request" });

    await user.click(screen.getByRole("button", { name: "Save project" }));
    await waitFor(() =>
      expect(screen.getByText(/All changes saved/)).toBeInTheDocument(),
    );
    expect(screen.getByRole("button", { name: "Undo" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Redo" })).toBeDisabled();
  });

  it("undoes inspector move as one history step", async () => {
    const store: Store = {
      projectId: "flow",
      revision: 1,
      content: linearContent(),
    };
    server(store);
    render(<Projects onClose={vi.fn()} />);
    const user = await open(store, "start");

    await user.click(screen.getByRole("button", { name: "Insert HTTP step" }));
    await screen.findAllByRole("button", { name: "Select HTTP request" });
    await user.click(
      screen.getAllByRole("button", { name: "Select HTTP request" })[0],
    );

    const node = document.querySelector(
      '[data-node-id^="http"]',
    ) as HTMLElement | null;
    expect(node).not.toBeNull();
    const beforeLeft = Number.parseFloat(node!.style.left || "0");

    await user.click(screen.getByRole("button", { name: "Move step right" }));
    await waitFor(() => {
      const moved = document.querySelector(
        '[data-node-id^="http"]',
      ) as HTMLElement;
      expect(Number.parseFloat(moved.style.left || "0")).toBeGreaterThan(
        beforeLeft,
      );
    });

    await user.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => {
      const restored = document.querySelector(
        '[data-node-id^="http"]',
      ) as HTMLElement;
      expect(Number.parseFloat(restored.style.left || "0")).toBe(beforeLeft);
    });
  });
});
