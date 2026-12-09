/**
 * Interactive canvas minimap (TVD-32): overview, viewport frame, click-to-pan.
 * Optional — hosts can omit it; Fit still lives on the zoom controls.
 */
import { useRef } from "react";
import type { ProjectDocument } from "./model";
import {
  scrollFromMinimapPoint,
  visibleWorldRect,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  type Bounds,
} from "./canvas-viewport";

const MINIMAP_W = 116;
const MINIMAP_H = 82;

export type CanvasMinimapProps = {
  document: ProjectDocument;
  selectedIds: ReadonlySet<string>;
  zoom: number;
  scrollLeft: number;
  scrollTop: number;
  viewportWidth: number;
  viewportHeight: number;
  onPanTo: (left: number, top: number) => void;
  onFit: () => void;
};

export default function CanvasMinimap({
  document,
  selectedIds,
  zoom,
  scrollLeft,
  scrollTop,
  viewportWidth,
  viewportHeight,
  onPanTo,
  onFit,
}: CanvasMinimapProps) {
  const svgRef = useRef<SVGSVGElement>(null);
  const visible: Bounds = visibleWorldRect(
    scrollLeft,
    scrollTop,
    { width: Math.max(1, viewportWidth), height: Math.max(1, viewportHeight) },
    zoom,
  );

  function panFromEvent(clientX: number, clientY: number) {
    const svg = svgRef.current;
    if (!svg) return;
    const box = svg.getBoundingClientRect();
    const x = ((clientX - box.left) / box.width) * MINIMAP_W;
    const y = ((clientY - box.top) / box.height) * MINIMAP_H;
    const next = scrollFromMinimapPoint(
      x,
      y,
      { width: MINIMAP_W, height: MINIMAP_H },
      {
        width: Math.max(1, viewportWidth),
        height: Math.max(1, viewportHeight),
      },
      zoom,
    );
    onPanTo(next.left, next.top);
  }

  return (
    <div className="canvas-minimap" data-testid="canvas-minimap">
      <button
        type="button"
        className="canvas-minimap-surface"
        aria-label="Pan canvas using minimap"
        title="Click to pan · double-click to fit"
        onClick={(event) => {
          event.preventDefault();
          panFromEvent(event.clientX, event.clientY);
        }}
        onDoubleClick={(event) => {
          event.preventDefault();
          onFit();
        }}
      >
        <svg
          ref={svgRef}
          width={MINIMAP_W}
          height={MINIMAP_H}
          viewBox={`0 0 ${WORLD_WIDTH} ${WORLD_HEIGHT}`}
          aria-hidden="true"
        >
          {document.edges.map((edge) => {
            const source = document.nodes.find(
              (node) => node.id === edge.source,
            );
            const target = document.nodes.find(
              (node) => node.id === edge.target,
            );
            if (!source || !target) return null;
            return (
              <path
                key={edge.id}
                d={`M${source.x} ${source.y} L${target.x} ${target.y}`}
                fill="none"
                stroke="#a9bfc7"
                strokeWidth="12"
              />
            );
          })}
          {document.nodes.map((node) => (
            <rect
              key={node.id}
              x={node.x - 30}
              y={node.y - 30}
              width="60"
              height="60"
              rx="8"
              fill={selectedIds.has(node.id) ? "#087f89" : "#55b4bd"}
            />
          ))}
          <rect
            className="canvas-minimap-viewport"
            data-testid="canvas-minimap-viewport"
            x={visible.x}
            y={visible.y}
            width={Math.max(8, visible.width)}
            height={Math.max(8, visible.height)}
            fill="rgb(8 127 137 / 18%)"
            stroke="#087f89"
            strokeWidth="10"
          />
        </svg>
      </button>
      <button
        type="button"
        className="canvas-minimap-fit"
        aria-label="Fit workflow using minimap"
        onClick={onFit}
      >
        Fit
      </button>
    </div>
  );
}
