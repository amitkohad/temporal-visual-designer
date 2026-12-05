/** Searchable Activity palette overlay for the connected Designer. */
import { useEffect, useRef } from "react";
import {
  DESIGNER_PALETTE_ENTRIES,
  filterPaletteEntries,
  type DesignerPaletteEntry,
  type DesignerPaletteKind,
} from "./activity-palette";

const decisionAsset = new URL("./assets/decision.svg", import.meta.url).href;
const childAsset = new URL("./assets/subworkflow.svg", import.meta.url).href;

export type ActivityPaletteProps = {
  open: boolean;
  search: string;
  onSearchChange: (value: string) => void;
  onClose: () => void;
  canInsert: boolean;
  inParallel: boolean;
  /** True when decision/parallel/join force graph.v1 (blocks proof-only entries). */
  graphRuntime: boolean;
  /** True when the selected step is an HTTP activity (Retry attach target). */
  canConfigureRetry: boolean;
  disabled?: boolean;
  onAdd: (kind: DesignerPaletteKind) => void;
  entries?: readonly DesignerPaletteEntry[];
};

export default function ActivityPalette({
  open,
  search,
  onSearchChange,
  onClose,
  canInsert,
  inParallel,
  graphRuntime,
  canConfigureRetry,
  disabled = false,
  onAdd,
  entries = DESIGNER_PALETTE_ENTRIES,
}: ActivityPaletteProps) {
  const searchInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (open) searchInput.current?.focus();
  }, [open]);
  if (!open) return null;
  const visible = filterPaletteEntries(entries, search);
  return (
    <section className="activity-panel" aria-label="Activity catalog">
      <div className="panel-heading">
        <h2>Activities</h2>
        <button type="button" aria-label="Close activities" onClick={onClose}>
          ×
        </button>
      </div>
      <label htmlFor="connected-activity-search">Search activities</label>
      <input
        id="connected-activity-search"
        ref={searchInput}
        type="search"
        value={search}
        disabled={disabled}
        onChange={(event) => onSearchChange(event.target.value)}
      />
      <p className="support-copy">
        Select a step with one outgoing path to insert after it. HTTP uses Dev
        mock fixtures by default (auth connection kinds are configured under
        Connections). Decision uses graph.v1 rules. Wait, Invoke Child Workflow,
        and Variables use proof.v1 / proof-authoring semantics (not available once
        Decision or parallel is on the canvas). Retry policy attaches to a selected
        HTTP activity (not a new node).
      </p>
      {visible.map((entry) => {
        const blockedByParallel = entry.outsideParallel && inParallel;
        const blockedByGraph = entry.proofOnly && graphRuntime;
        const configureOnly = Boolean(entry.configureOnly);
        const blockedConfigure = configureOnly && !canConfigureRetry;
        const insertBlocked =
          !configureOnly && (!canInsert || blockedByParallel || blockedByGraph);
        const actionLabel = configureOnly
          ? `Configure ${entry.label}`
          : `Add ${entry.label}`;
        return (
          <button
            type="button"
            className="activity-card"
            aria-label={actionLabel}
            key={entry.kind}
            disabled={disabled || insertBlocked || blockedConfigure}
            onClick={() => onAdd(entry.kind)}
          >
            <strong>
              {entry.kind === "http" && (
                <span aria-hidden="true" className="activity-card-glyph">
                  ⇄
                </span>
              )}
              {entry.kind === "decision" && (
                <img src={decisionAsset} alt="" width={18} height={18} />
              )}
              {entry.kind === "wait" && (
                <span aria-hidden="true" className="activity-card-glyph">
                  ◷
                </span>
              )}
              {entry.kind === "child_workflow" && (
                <img src={childAsset} alt="" width={18} height={18} />
              )}
              {entry.kind === "variables" && (
                <span aria-hidden="true" className="activity-card-glyph">
                  𝑥
                </span>
              )}
              {entry.kind === "retry" && (
                <span aria-hidden="true" className="activity-card-glyph">
                  ↻
                </span>
              )}{" "}
              {configureOnly
                ? `Configure ${entry.label}`
                : `Add ${entry.label}`}
            </strong>
            <span>{entry.detail}</span>
            {blockedByParallel && (
              <span>
                Decisions cannot be placed inside a parallel block. Insert
                before the fork or after the join.
              </span>
            )}
            {blockedByGraph && entry.kind === "wait" && (
              <span>
                Wait is proof.v1 only (ADR 0073 rejects wait in graph.v1).
                Remove Decision, parallel, and join to use a durable timer, or
                keep Wait on a linear proof workflow.
              </span>
            )}
            {blockedByGraph && entry.kind === "child_workflow" && (
              <span>
                Invoke Child Workflow is proof.v1 only (ADR 0073 rejects
                child_workflow in graph.v1). Remove Decision, parallel, and join
                to use a child workflow on a linear proof path.
              </span>
            )}
            {blockedByGraph && entry.kind === "variables" && (
              <span>
                Variables is proof authoring only (ADR 0073 rejects set_data in
                graph.v1). Remove Decision, parallel, and join to declare
                variables on a linear proof workflow.
              </span>
            )}
            {blockedConfigure && (
              <span>
                Select an HTTP activity step to attach a retry policy (attempts,
                backoff, non-retryable errors).
              </span>
            )}
          </button>
        );
      })}
      {visible.length === 0 && <p>No activities match your search.</p>}
      {!canInsert && (
        <p className="support-copy">
          Choose a step with one outgoing path to insert Decision, Wait,
          Variables, or
          Child Workflow. Limit: 50 steps. Retry policy needs a selected HTTP
          activity.
        </p>
      )}
    </section>
  );
}
