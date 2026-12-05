/**
 * Floating ghost + window listeners for Activity palette drag sessions (TVD-28).
 * Escape cancels; drop commits only when the parent reports a valid target.
 */
import { useEffect, useRef } from "react";
import {
  PALETTE_DRAG_THRESHOLD_PX,
  type PaletteDragSession,
  type PaletteDropEvaluation,
} from "./palette-dnd";
import type { DesignerPaletteKind } from "./activity-palette";
import "./palette-dnd.css";

export type PaletteDragLayerProps = {
  session: PaletteDragSession | null;
  evaluation: PaletteDropEvaluation | null;
  overCanvas: boolean;
  labelFor: (kind: DesignerPaletteKind) => string;
  onMove: (clientX: number, clientY: number, active: boolean) => void;
  onDrop: (
    kind: DesignerPaletteKind,
    clientX: number,
    clientY: number,
  ) => void;
  /** Escape / blur cancel. Below-threshold pointerup uses onClickFallback. */
  onCancel: () => void;
  /** Pointerup without crossing the drag threshold — keep click-to-insert. */
  onClickFallback: () => void;
};

export default function PaletteDragLayer({
  session,
  evaluation,
  overCanvas,
  labelFor,
  onMove,
  onDrop,
  onCancel,
  onClickFallback,
}: PaletteDragLayerProps) {
  const sessionRef = useRef(session);
  sessionRef.current = session;

  useEffect(() => {
    if (!session) return;

    const onPointerMove = (event: PointerEvent) => {
      const current = sessionRef.current;
      if (!current || event.pointerId !== current.pointerId) return;
      const dx = event.clientX - current.originClientX;
      const dy = event.clientY - current.originClientY;
      const active =
        current.active ||
        Math.hypot(dx, dy) >= PALETTE_DRAG_THRESHOLD_PX;
      onMove(event.clientX, event.clientY, active);
    };

    const onPointerUp = (event: PointerEvent) => {
      const current = sessionRef.current;
      if (!current || event.pointerId !== current.pointerId) return;
      if (current.active) {
        onDrop(current.kind, event.clientX, event.clientY);
      } else {
        // Below threshold: clear session and let the card click fire.
        onClickFallback();
      }
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onCancel();
      }
    };

    const onBlur = () => onCancel();

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("blur", onBlur);
    };
  }, [session, onMove, onDrop, onCancel, onClickFallback]);

  if (!session?.active) return null;

  const valid = Boolean(overCanvas && evaluation?.valid);
  const invalid = Boolean(overCanvas && evaluation && !evaluation.valid);
  const status = !overCanvas
    ? "Drag onto the canvas · Esc to cancel"
    : valid
      ? evaluation?.mode === "configure"
        ? "Release to configure"
        : "Release to insert"
      : (evaluation?.reason ?? "Invalid drop target");

  return (
    <div
      className={`palette-drag-ghost ${valid ? "palette-drag-ghost-valid" : ""} ${invalid ? "palette-drag-ghost-invalid" : ""}`}
      style={{ left: session.clientX, top: session.clientY }}
      role="status"
      aria-live="polite"
      data-palette-drag-kind={session.kind}
      data-palette-drag-valid={valid ? "true" : "false"}
    >
      <strong>{labelFor(session.kind)}</strong>
      <span>{status}</span>
    </div>
  );
}
