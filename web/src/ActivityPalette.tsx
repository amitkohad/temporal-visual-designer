/** Searchable Activity palette overlay for the connected Designer. */
import {
  useEffect,
  useRef,
  type MutableRefObject,
  type PointerEvent as ReactPointerEvent,
} from "react";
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
  /**
   * Optional pointer-drag start for canvas drop (TVD-28). Click-to-insert stays
   * available; parent suppresses the click when the gesture crossed the drag
   * threshold.
   */
  onPalettePointerDown?: (
    kind: DesignerPaletteKind,
    event: ReactPointerEvent<HTMLButtonElement>,
  ) => void;
  /** Kind currently mid-drag, for card affordance styling. */
  draggingKind?: DesignerPaletteKind | null;
  /** When true, skip the card click (drag already committed or cancelled). */
  suppressClickRef?: MutableRefObject<boolean>;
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
  onPalettePointerDown,
  draggingKind = null,
  suppressClickRef,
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
        Select a step with one outgoing path to insert after it, or drag a card
        onto the canvas (Esc cancels). HTTP uses Dev mock fixtures by default
        (auth connection kinds are configured under Connections). Decision uses
        graph.v1 rules. Wait, SQL Query, Blob get/put, Invoke Child Workflow,
        and Variables use proof.v1 / proof-authoring semantics (not available
        once Decision or parallel is on the canvas). Retry policy attaches to a
        selected HTTP activity (not a new node).
      </p>
      {visible.map((entry) => {
        const blockedByParallel = entry.outsideParallel && inParallel;
        const blockedByGraph = entry.proofOnly && graphRuntime;
        const configureOnly = Boolean(entry.configureOnly);
        const blockedConfigure = configureOnly && !canConfigureRetry;
        const insertBlocked =
          !configureOnly && (!canInsert || blockedByParallel || blockedByGraph);
        // Click still requires a selected insert/configure point. Drag resolves
        // the target under the pointer, so only globally impossible entries
        // (proof-only under graph.v1) stay non-draggable.
        const clickBlocked = insertBlocked || blockedConfigure;
        const dragBlocked = disabled || blockedByGraph;
        const actionLabel = configureOnly
          ? `Configure ${entry.label}`
          : `Add ${entry.label}`;
        const draggable = Boolean(onPalettePointerDown) && !dragBlocked;
        return (
          <button
            type="button"
            className="activity-card"
            aria-label={actionLabel}
            key={entry.kind}
            disabled={disabled || (clickBlocked && !draggable)}
            data-palette-draggable={draggable ? "true" : undefined}
            data-palette-dragging={
              draggingKind === entry.kind ? "true" : undefined
            }
            onPointerDown={(event) => {
              if (!draggable || event.button !== 0) return;
              onPalettePointerDown?.(entry.kind, event);
            }}
            onClick={() => {
              if (suppressClickRef?.current) {
                suppressClickRef.current = false;
                return;
              }
              if (clickBlocked) return;
              onAdd(entry.kind);
            }}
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
              {(entry.kind === "sql" || entry.kind === "sql_execute") && (
                <span aria-hidden="true" className="activity-card-glyph">
                  ⊠
                </span>
              )}
              {entry.kind === "json_map" && (
                <span aria-hidden="true" className="activity-card-glyph">
                  ⇔
                </span>
              )}
              {entry.kind === "wait" && (
                <span aria-hidden="true" className="activity-card-glyph">
                  ◷
                </span>
              )}
              {entry.kind === "delay_until" && (
                <span aria-hidden="true" className="activity-card-glyph">
                  ▣
                </span>
              )}
              {(entry.kind === "blob_get" || entry.kind === "blob_put") && (
                <span aria-hidden="true" className="activity-card-glyph">
                  ▤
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
            {blockedByGraph && entry.kind === "sql" && (
              <span>
                SQL Query is proof.v1 only (ADR 0073 rejects non-HTTP activities
                in graph.v1). Remove Decision, parallel, and join to use SQL on
                a linear proof workflow.
              </span>
            )}
            {blockedByGraph && entry.kind === "json_map" && (
              <span>
                JSON map is proof.v1 only (ADR 0073 keeps graph.v1
                HTTP-mock-only). Remove Decision, parallel, and join to use JSON
                map on a linear proof workflow.
              </span>
            )}
            {blockedByGraph && entry.kind === "sql_execute" && (
              <span>
                SQL Execute is proof.v1 only (ADR 0073 rejects non-HTTP
                activities in graph.v1). Remove Decision, parallel, and join to
                use SQL Execute on a linear proof workflow.
              </span>
            )}
            {blockedByGraph && entry.kind === "wait" && (
              <span>
                Wait is proof.v1 only (ADR 0073 rejects wait in graph.v1).
                Remove Decision, parallel, and join to use a durable timer, or
                keep Wait on a linear proof workflow.
              </span>
            )}
            {blockedByGraph && entry.kind === "delay_until" && (
              <span>
                Delay until is proof.v1 only (ADR 0073 rejects wait in
                graph.v1). Remove Decision, parallel, and join to use a calendar
                wait on a linear proof workflow.
              </span>
            )}
            {blockedByGraph &&
              (entry.kind === "blob_get" || entry.kind === "blob_put") && (
                <span>
                  Blob get/put are proof.v1 only (ADR 0073 keeps graph.v1
                  HTTP-mock-only). Remove Decision, parallel, and join to use
                  blob activities on a linear proof workflow.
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
          Choose a step with one outgoing path to insert Decision, Wait, Blob,
          Variables, or Child Workflow — or drag a card onto the canvas. Limit:
          50 steps. Retry policy needs a selected HTTP activity.
        </p>
      )}
    </section>
  );
}
