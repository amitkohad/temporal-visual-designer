import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";

export const INFO_ENV = "NEXUSFLOW_LIVE_INFO";

export default async function globalSetup() {
  if (process.env[INFO_ENV]) return;
  const root = resolve(import.meta.dirname, "..", "..");
  const directory = mkdtempSync(join(tmpdir(), "nexusflow-live-"));
  const child: ChildProcess = spawn(
    "uv",
    [
      "run",
      "python",
      "-m",
      "nexusflow.tests.system.live_stack",
      "--state-dir",
      join(directory, "state"),
    ],
    { cwd: root, stdio: ["pipe", "pipe", "inherit"] },
  );
  const line = await new Promise<string>((resolveLine, reject) => {
    const timer = setTimeout(
      () => reject(new Error("Live stack did not become ready in 120s")),
      120_000,
    );
    child.once("exit", (code) =>
      reject(new Error(`Live stack exited early (${code})`)),
    );
    createInterface({ input: child.stdout! }).once("line", (value) => {
      clearTimeout(timer);
      resolveLine(value);
    });
  });
  const infoPath = join(directory, "stack.json");
  writeFileSync(infoPath, line, { mode: 0o600 });
  process.env[INFO_ENV] = infoPath;
  return async () => {
    child.stdin!.end();
    await new Promise<void>((done) => {
      const timer = setTimeout(() => {
        child.kill("SIGKILL");
        done();
      }, 30_000);
      child.once("exit", () => {
        clearTimeout(timer);
        done();
      });
      if (child.exitCode !== null) done();
    });
  };
}
