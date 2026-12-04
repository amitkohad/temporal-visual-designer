/** Thin App-owned helpers for MVP Dev-loop composition. */
import type { DesignerPublishGate } from "./Projects";
import type { ExecutionProgress } from "./graph-contract";
import type { ProjectConnection } from "./project-api";

export type AppView =
  | "sample"
  | "projects"
  | "release"
  | "tasks"
  | "forms"
  | "connections"
  | "admin"
  | "promote"
  | "prod"
  | "debugger";

export const emptyPublishGate: DesignerPublishGate = {
  connection: null,
  projectId: null,
  headRevision: null,
  workflowId: null,
  validationIssues: [],
  publishBlocked: false,
};

export type ReleaseTargets = {
  connection: ProjectConnection;
  projectId: string;
  headRevision: number;
  workflowId: string;
};

/** Returns mount props for ReleaseControls when the Designer gate is complete. */
export function releaseTargetsFromGate(
  gate: DesignerPublishGate,
): ReleaseTargets | null {
  if (
    !gate.connection ||
    !gate.projectId ||
    gate.headRevision == null ||
    gate.headRevision < 1 ||
    !gate.workflowId
  ) {
    return null;
  }
  return {
    connection: gate.connection,
    projectId: gate.projectId,
    headRevision: gate.headRevision,
    workflowId: gate.workflowId,
  };
}

export type ActiveRun = { projectId: string; progress: ExecutionProgress };

/**
 * Run the Tasks inbox opens filtered to: an explicit deep link wins, otherwise the run of the
 * current project that the Designer overlay shows as waiting for a human decision.
 */
export function tasksRunFilter(
  explicitRunId: string,
  activeRun: ActiveRun | null,
  projectId: string | null,
): string {
  if (explicitRunId) return explicitRunId;
  if (
    activeRun &&
    activeRun.projectId === projectId &&
    activeRun.progress.run_state === "waiting_approval"
  )
    return activeRun.progress.execution_id;
  return "";
}
