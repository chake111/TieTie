import { Fragment } from "react";
import { ARROW, STROKE_TONES, type NormalizedArrow } from "@tietie/shared";

interface ArrowsBottomSvgProps {
  arrows: readonly NormalizedArrow[];
  selectedId: string | undefined;
  onSelect(id: string, shift?: boolean): boolean;
  registerPath(id: string, node: SVGPathElement | null): void;
  registerHit(id: string, node: SVGPathElement | null): void;
}

export function ArrowsBottomSvg({
  arrows,
  selectedId,
  onSelect,
  registerPath,
  registerHit,
}: ArrowsBottomSvgProps) {
  return (
    <svg className="world-layer-pane layer-arrow-paths arrow-svg">
      {arrows.map((arrow) => (
        <Fragment key={arrow.id}>
          <path
            data-arrow-path=""
            className={
              arrow.id === selectedId ? "arrow-path is-selected" : "arrow-path"
            }
            fill="none"
            stroke={STROKE_TONES[arrow.color].color}
            strokeWidth={ARROW.width}
            strokeLinecap={ARROW.linecap}
            strokeDasharray={
              arrow.style === "dashed" ? ARROW.dashArray : undefined
            }
            ref={(node) => {
              registerPath(arrow.id, node);
            }}
          />
          <path
            className="arrow-hit"
            role="button"
            tabIndex={0}
            aria-label="选中连线"
            fill="none"
            stroke="transparent"
            strokeWidth={14}
            strokeLinecap={ARROW.linecap}
            onPointerDown={(event) => {
              if (event.button === 0 && onSelect(arrow.id, event.shiftKey))
                event.stopPropagation();
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                event.stopPropagation();
                onSelect(arrow.id);
              }
            }}
            ref={(node) => {
              registerHit(arrow.id, node);
            }}
          />
        </Fragment>
      ))}
    </svg>
  );
}
