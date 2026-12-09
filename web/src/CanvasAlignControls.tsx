/** Align / distribute / snap controls for a multi-selection (TVD-30). */
import type { AlignCommand, DistributeCommand } from "./canvas-align";
import "./canvas-align.css";

export type CanvasAlignControlsProps = {
  selectedCount: number;
  disabled?: boolean;
  onAlign: (command: AlignCommand) => void;
  onDistribute: (command: DistributeCommand) => void;
  onSnapToGrid: () => void;
};

const ALIGN_ACTIONS: { command: AlignCommand; label: string }[] = [
  { command: "left", label: "Align left" },
  { command: "center", label: "Align center" },
  { command: "right", label: "Align right" },
  { command: "top", label: "Align top" },
  { command: "middle", label: "Align middle" },
  { command: "bottom", label: "Align bottom" },
];

export default function CanvasAlignControls({
  selectedCount,
  disabled = false,
  onAlign,
  onDistribute,
  onSnapToGrid,
}: CanvasAlignControlsProps) {
  const canAlign = selectedCount >= 2;
  const canDistribute = selectedCount >= 3;
  const canSnap = selectedCount >= 1;
  return (
    <fieldset disabled={disabled} className="canvas-align-controls">
      <legend>
        Align selection
        {selectedCount > 1 ? ` (${selectedCount})` : ""}
      </legend>
      <div className="canvas-align-row" role="group" aria-label="Align">
        {ALIGN_ACTIONS.map((action) => (
          <button
            key={action.command}
            type="button"
            aria-label={action.label}
            disabled={!canAlign}
            onClick={() => onAlign(action.command)}
          >
            {action.label.replace("Align ", "")}
          </button>
        ))}
      </div>
      <div className="canvas-align-row" role="group" aria-label="Distribute">
        <button
          type="button"
          aria-label="Distribute horizontally"
          disabled={!canDistribute}
          onClick={() => onDistribute("horizontal")}
        >
          Distribute ↔
        </button>
        <button
          type="button"
          aria-label="Distribute vertically"
          disabled={!canDistribute}
          onClick={() => onDistribute("vertical")}
        >
          Distribute ↕
        </button>
        <button
          type="button"
          aria-label="Snap selection to grid"
          disabled={!canSnap}
          onClick={onSnapToGrid}
        >
          Snap to grid
        </button>
      </div>
      <p className="support-copy">
        Select two or more steps to align; three or more to distribute. Snap
        uses the canvas 24px grid.
      </p>
    </fieldset>
  );
}
