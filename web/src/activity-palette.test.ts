import { describe, expect, it } from "vitest";
import {
  DESIGNER_PALETTE_ENTRIES,
  filterPaletteEntries,
} from "./activity-palette";

describe("Designer Activity palette entries", () => {
  it("exposes HTTP, Decision, SQL Query, SQL Execute, JSON map, Wait, Delay until, Blob get/put, Child Workflow, Variables, and Retry as first-class palette entries", () => {
    expect(DESIGNER_PALETTE_ENTRIES.map((entry) => entry.kind)).toEqual([
      "http",
      "decision",
      "sql",
      "sql_execute",
      "json_map",
      "wait",
      "delay_until",
      "blob_get",
      "blob_put",
      "child_workflow",
      "variables",
      "retry",
    ]);
    const http = DESIGNER_PALETTE_ENTRIES.find((e) => e.kind === "http")!;
    expect(http.label).toBe("HTTP");
    expect(http.proofOnly).toBe(false);
    const decision = DESIGNER_PALETTE_ENTRIES.find(
      (e) => e.kind === "decision",
    )!;
    expect(decision.label).toBe("Decision");
    expect(decision.outsideParallel).toBe(true);
    const sql = DESIGNER_PALETTE_ENTRIES.find((e) => e.kind === "sql")!;
    expect(sql.label).toBe("SQL Query");
    expect(sql.proofOnly).toBe(true);
    expect(sql.keywords).toEqual(
      expect.arrayContaining(["sql", "select", "nexus.sql.query"]),
    );
    const sqlExecute = DESIGNER_PALETTE_ENTRIES.find(
      (e) => e.kind === "sql_execute",
    )!;
    expect(sqlExecute.label).toBe("SQL Execute");
    expect(sqlExecute.proofOnly).toBe(true);
    expect(sqlExecute.keywords).toEqual(
      expect.arrayContaining(["nexus.sql.execute", "execute", "insert"]),
    );

    const jsonMap = DESIGNER_PALETTE_ENTRIES.find(
      (e) => e.kind === "json_map",
    )!;
    expect(jsonMap.label).toBe("JSON map");
    expect(jsonMap.proofOnly).toBe(true);
    expect(jsonMap.keywords).toEqual(
      expect.arrayContaining(["transform", "pointer", "nexus.json.map"]),
    );
    const wait = DESIGNER_PALETTE_ENTRIES.find((e) => e.kind === "wait")!;
    expect(wait.proofOnly).toBe(true);
    const delayUntil = DESIGNER_PALETTE_ENTRIES.find(
      (e) => e.kind === "delay_until",
    )!;
    expect(delayUntil.label).toBe("Delay until");
    expect(delayUntil.proofOnly).toBe(true);
    expect(delayUntil.keywords).toEqual(
      expect.arrayContaining(["calendar", "timezone", "until"]),
    );
    const blobGet = DESIGNER_PALETTE_ENTRIES.find(
      (e) => e.kind === "blob_get",
    )!;
    expect(blobGet.proofOnly).toBe(true);
    expect(blobGet.keywords).toContain("nexus.blob.get");
    const blobPut = DESIGNER_PALETTE_ENTRIES.find(
      (e) => e.kind === "blob_put",
    )!;
    expect(blobPut.proofOnly).toBe(true);
    expect(blobPut.keywords).toContain("nexus.blob.put");
    const child = DESIGNER_PALETTE_ENTRIES.find(
      (e) => e.kind === "child_workflow",
    )!;
    expect(child.proofOnly).toBe(true);
    const variables = DESIGNER_PALETTE_ENTRIES.find(
      (e) => e.kind === "variables",
    )!;
    expect(variables.label).toBe("Variables");
    expect(variables.proofOnly).toBe(true);
    expect(variables.detail.toLowerCase()).toContain("set_data");
    const retry = DESIGNER_PALETTE_ENTRIES.find((e) => e.kind === "retry")!;
    expect(retry.configureOnly).toBe(true);
  });

  it("filters by label, kind and keywords", () => {
    expect(
      filterPaletteEntries(DESIGNER_PALETTE_ENTRIES, "oauth").map(
        (e) => e.kind,
      ),
    ).toEqual(["http"]);
    expect(
      filterPaletteEntries(DESIGNER_PALETTE_ENTRIES, "switch").map(
        (e) => e.kind,
      ),
    ).toEqual(["decision"]);
    expect(
      filterPaletteEntries(DESIGNER_PALETTE_ENTRIES, "timer").map(
        (e) => e.kind,
      ),
    ).toEqual(["wait"]);
    expect(
      filterPaletteEntries(DESIGNER_PALETTE_ENTRIES, "calendar").map(
        (e) => e.kind,
      ),
    ).toEqual(["delay_until"]);
    expect(
      filterPaletteEntries(DESIGNER_PALETTE_ENTRIES, "timezone").map(
        (e) => e.kind,
      ),
    ).toEqual(["delay_until"]);
    expect(
      filterPaletteEntries(DESIGNER_PALETTE_ENTRIES, "subworkflow").map(
        (e) => e.kind,
      ),
    ).toEqual(["child_workflow"]);
    expect(
      filterPaletteEntries(DESIGNER_PALETTE_ENTRIES, "set_data").map(
        (e) => e.kind,
      ),
    ).toEqual(["variables"]);
    expect(
      filterPaletteEntries(DESIGNER_PALETTE_ENTRIES, "assign").map(
        (e) => e.kind,
      ),
    ).toEqual(["variables"]);
    expect(
      filterPaletteEntries(DESIGNER_PALETTE_ENTRIES, "nexus.blob.get").map(
        (e) => e.kind,
      ),
    ).toEqual(["blob_get"]);
    expect(
      filterPaletteEntries(DESIGNER_PALETTE_ENTRIES, "upload").map(
        (e) => e.kind,
      ),
    ).toEqual(["blob_put"]);
    expect(
      filterPaletteEntries(DESIGNER_PALETTE_ENTRIES, "backoff").map(
        (e) => e.kind,
      ),
    ).toEqual(["retry"]);
    expect(
      filterPaletteEntries(DESIGNER_PALETTE_ENTRIES, "nexus.sql.query").map(
        (e) => e.kind,
      ),
    ).toEqual(["sql"]);
    expect(
      filterPaletteEntries(DESIGNER_PALETTE_ENTRIES, "sql").map((e) => e.kind),
    ).toEqual(["sql", "sql_execute"]);
    expect(
      filterPaletteEntries(DESIGNER_PALETTE_ENTRIES, "database").map(
        (e) => e.kind,
      ),
    ).toEqual(["sql", "sql_execute"]);
    expect(
      filterPaletteEntries(DESIGNER_PALETTE_ENTRIES, "nexus.sql.execute").map(
        (e) => e.kind,
      ),
    ).toEqual(["sql_execute"]);
    expect(
      filterPaletteEntries(DESIGNER_PALETTE_ENTRIES, "nexus.json.map").map(
        (e) => e.kind,
      ),
    ).toEqual(["json_map"]);
    expect(
      filterPaletteEntries(DESIGNER_PALETTE_ENTRIES, "transform").map(
        (e) => e.kind,
      ),
    ).toEqual(["json_map"]);
    expect(filterPaletteEntries(DESIGNER_PALETTE_ENTRIES, "email")).toEqual([]);
  });
});
