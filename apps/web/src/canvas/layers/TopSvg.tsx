import { ARROW, STROKE_TONES, type NormalizedArrow } from "@tietie/shared";

export function TopSvg({
  arrows,
  registerHead,
}: {
  arrows: readonly NormalizedArrow[];
  registerHead(id: string, node: SVGPathElement | null): void;
}) {
  return (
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
          strokeWidth={ARROW.width}
          markerEnd={`url(#${STROKE_TONES[arrow.color].markerId})`}
          ref={(node) => {
            registerHead(arrow.id, node);
          }}
        />
      ))}
    </svg>
  );
}
