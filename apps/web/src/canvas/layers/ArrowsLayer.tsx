import {
  useCallback,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  type Ref,
} from "react";
import { ARROW, STROKE_TONES, type NormalizedArrow } from "@tietie/shared";
import type { Box, Point } from "../actions";

function edge(box: Box, dx: number, dy: number): Point {
  const fraction = Math.min(box.w / 2 / Math.abs(dx), box.h / 2 / Math.abs(dy));
  return {
    x: box.x + box.w / 2 + dx * fraction,
    y: box.y + box.h / 2 + dy * fraction,
  };
}

function pathBetween(from: Box, to: Box): string {
  const dx = to.x + to.w / 2 - from.x - from.w / 2;
  const dy = to.y + to.h / 2 - from.y - from.h / 2;
  const distance = Math.hypot(dx, dy);
  if (distance < ARROW.minDistance) return "";
  const start = edge(from, dx, dy);
  const end = edge(to, -dx, -dy);
  const bend = Math.min(ARROW.maxBend, distance * ARROW.bendRatio);
  const controlX = (start.x + end.x) / 2 - (dy * bend) / distance;
  const controlY = (start.y + end.y) / 2 + (dx * bend) / distance;
  return `M ${start.x} ${start.y} Q ${controlX} ${controlY} ${end.x} ${end.y}`;
}

interface ArrowLayerProps {
  arrows: readonly NormalizedArrow[];
  boxFor(id: string): Box | undefined;
  redrawRef: Ref<(id?: string) => void>;
  selectedId?: string;
  onSelect(id: string): boolean;
}

export function ArrowsLayer({
  arrows,
  boxFor,
  redrawRef,
  selectedId,
  onSelect,
}: ArrowLayerProps) {
  const paths = useRef(new Map<string, SVGPathElement>());
  const heads = useRef(new Map<string, SVGPathElement>());
  const redraw = useCallback(
    (id?: string) => {
      for (const arrow of arrows) {
        if (id && arrow.fromId !== id && arrow.toId !== id) continue;
        const from = boxFor(arrow.fromId);
        const to = boxFor(arrow.toId);
        const path = from && to ? pathBetween(from, to) : "";
        paths.current.get(arrow.id)?.setAttribute("d", path);
        heads.current.get(arrow.id)?.setAttribute("d", path);
      }
    },
    [arrows, boxFor],
  );
  useImperativeHandle(redrawRef, () => redraw, [redraw]);
  useLayoutEffect(() => {
    redraw();
  }, [redraw]);

  return (
    <>
      <svg className="world-layer-pane layer-arrow-paths arrow-svg">
        {arrows.map((arrow) => (
          <path
            key={arrow.id}
            data-arrow-path=""
            className={
              selectedId === arrow.id ? "arrow-path is-selected" : "arrow-path"
            }
            role="button"
            tabIndex={0}
            aria-label="选中连线"
            fill="none"
            stroke={STROKE_TONES[arrow.color].color}
            strokeWidth={ARROW.width}
            strokeLinecap={ARROW.linecap}
            strokeDasharray={
              arrow.style === "dashed" ? ARROW.dashArray : undefined
            }
            onPointerDown={(event) => {
              if (event.button !== 0) return;
              if (onSelect(arrow.id)) event.stopPropagation();
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                event.stopPropagation();
                onSelect(arrow.id);
              }
            }}
            ref={(node) => {
              if (node) paths.current.set(arrow.id, node);
              else paths.current.delete(arrow.id);
            }}
          />
        ))}
      </svg>
      <svg
        className="world-layer-pane layer-arrow-heads arrow-svg"
        aria-hidden="true"
      >
        <defs>
          {Object.values(STROKE_TONES).map(({ markerId, color }) => (
            <marker
              key={markerId}
              id={markerId}
              viewBox="0 0 12 10"
              refX="11"
              refY="5"
              markerWidth="12"
              markerHeight="10"
              markerUnits="userSpaceOnUse"
              orient="auto"
            >
              <path d="M 0 0 L 12 5 L 0 10 Z" fill={color} />
            </marker>
          ))}
        </defs>
        {arrows.map((arrow) => (
          <path
            key={arrow.id}
            fill="none"
            stroke="transparent"
            markerEnd={`url(#${STROKE_TONES[arrow.color].markerId})`}
            ref={(node) => {
              if (node) heads.current.set(arrow.id, node);
              else heads.current.delete(arrow.id);
            }}
          />
        ))}
      </svg>
    </>
  );
}
