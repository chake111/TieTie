import type { PointerEvent, Ref } from "react";
import {
  ARROW,
  AVATAR_TONES,
  PEN,
  STROKE_TONES,
  type NormalizedArrow,
  type NormalizedStroke,
  type StrokeColor,
} from "@tietie/shared";
import type { OnlineMember } from "../../sync/awareness";
import { strokePath } from "../PenController";

export interface StrokeLayerProps {
  strokes: readonly NormalizedStroke[];
  selectedIds: ReadonlySet<string> | undefined;
  remoteSelections: ReadonlyMap<string, readonly OnlineMember[]>;
  penColor: StrokeColor;
  previewRef: Ref<SVGPathElement>;
  onStrokePress(id: string, event: PointerEvent<SVGPathElement>): void;
  onStrokeSelect(id: string, shift: boolean): void;
  registerStroke(id: string, node: SVGGElement | null): void;
}

export function TopSvg({
  arrows,
  registerHead,
  strokes,
  selectedIds,
  remoteSelections,
  penColor,
  previewRef,
  onStrokePress,
  onStrokeSelect,
  registerStroke,
}: StrokeLayerProps & {
  arrows: readonly NormalizedArrow[];
  registerHead(id: string, node: SVGPathElement | null): void;
}) {
  // eslint-disable-next-line security/detect-object-injection -- penColor comes from the fixed toolbar palette.
  const penTone = STROKE_TONES[penColor];
  return (
    <svg className="world-layer-pane layer-arrow-heads arrow-svg">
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
          aria-hidden="true"
          fill="none"
          stroke="transparent"
          strokeWidth={ARROW.width}
          markerEnd={`url(#${STROKE_TONES[arrow.color].markerId})`}
          ref={(node) => {
            registerHead(arrow.id, node);
          }}
        />
      ))}
      {strokes.map((stroke) => {
        const d = strokePath(stroke.points);
        const selected = selectedIds?.has(stroke.id);
        return (
          <g
            key={stroke.id}
            data-stroke=""
            className={selected ? "stroke-group is-selected" : "stroke-group"}
            transform={`translate(${stroke.x} ${stroke.y})`}
            fill="none"
            strokeLinecap="round"
            strokeLinejoin="round"
            ref={(node) => {
              registerStroke(stroke.id, node);
            }}
          >
            {remoteSelections.get(stroke.id)?.map((member, index) => (
              <path
                key={member.sessionId}
                d={d}
                aria-hidden="true"
                stroke={AVATAR_TONES[member.color].color}
                strokeWidth={PEN.width + 4 + 2 * index}
              />
            ))}
            {selected && (
              <path
                d={d}
                aria-hidden="true"
                className="stroke-selection"
                strokeWidth={PEN.width + 4}
              />
            )}
            <path
              data-stroke-path=""
              d={d}
              stroke={STROKE_TONES[stroke.color].color}
              strokeWidth={PEN.width}
              aria-hidden="true"
            />
            <path
              className="stroke-hit"
              d={d}
              stroke="transparent"
              strokeWidth={14}
              role="button"
              tabIndex={0}
              aria-label="选中笔迹"
              onPointerDown={(event) => onStrokePress(stroke.id, event)}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  event.stopPropagation();
                  onStrokeSelect(stroke.id, event.shiftKey);
                }
              }}
            />
          </g>
        );
      })}
      <path
        ref={previewRef}
        aria-hidden="true"
        fill="none"
        stroke={penTone.color}
        strokeWidth={PEN.width}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
