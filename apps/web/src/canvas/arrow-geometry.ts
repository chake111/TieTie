import { ARROW, type ElementType } from "@tietie/shared";
import type { Box, Point } from "./actions";

export interface ArrowEndpoint extends Box {
  type: ElementType;
}

function edge(box: ArrowEndpoint, dx: number, dy: number): Point {
  const fraction =
    box.type === "circle"
      ? box.w / 2 / Math.hypot(dx, dy)
      : Math.min(box.w / 2 / Math.abs(dx), box.h / 2 / Math.abs(dy));
  return {
    x: box.x + box.w / 2 + dx * fraction,
    y: box.y + box.h / 2 + dy * fraction,
  };
}

export function arrowGeometry(
  from: ArrowEndpoint,
  to: ArrowEndpoint,
  opposite: boolean,
): { path: string; midpoint: Point } | undefined {
  const dx = to.x + to.w / 2 - from.x - from.w / 2;
  const dy = to.y + to.h / 2 - from.y - from.h / 2;
  const distance = Math.hypot(dx, dy);
  if (distance < ARROW.minDistance) return;
  const start = edge(from, dx, dy);
  const end = edge(to, -dx, -dy);
  const bend = Math.max(
    Math.min(ARROW.maxBend, distance * ARROW.bendRatio),
    opposite ? 2 * ARROW.minOppositeOffset : 0,
  );
  const x = (start.x + end.x) / 2 - (dy * bend) / distance;
  const y = (start.y + end.y) / 2 + (dx * bend) / distance;
  const t = ARROW.labelT;
  return {
    path: `M ${start.x} ${start.y} Q ${x} ${y} ${end.x} ${end.y}`,
    midpoint: {
      x: (1 - t) ** 2 * start.x + 2 * (1 - t) * t * x + t ** 2 * end.x,
      y: (1 - t) ** 2 * start.y + 2 * (1 - t) * t * y + t ** 2 * end.y,
    },
  };
}
