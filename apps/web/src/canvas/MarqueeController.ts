import type { Box, Point } from "./actions";

export function marqueeBounds(start: Point, end: Point): Box {
  return {
    x: Math.min(start.x, end.x),
    y: Math.min(start.y, end.y),
    w: Math.abs(end.x - start.x),
    h: Math.abs(end.y - start.y),
  };
}

export function intersects(left: Box, right: Box): boolean {
  return (
    left.x <= right.x + right.w &&
    right.x <= left.x + left.w &&
    left.y <= right.y + right.h &&
    right.y <= left.y + left.h
  );
}

export function paintMarquee(node: HTMLElement, bounds?: Box): void {
  node.hidden = !bounds;
  if (!bounds) return;
  const { x, y, w, h } = bounds;
  node.style.transform = `translate(${x}px, ${y}px)`;
  node.style.width = `${w}px`;
  node.style.height = `${h}px`;
}
