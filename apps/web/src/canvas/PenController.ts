import {
  PEN,
  WORLD_MAX,
  WORLD_MIN,
  type NormalizedStroke,
} from "@tietie/shared";
import { clamp, type Box, type Point } from "./actions";

export class PenController {
  readonly origin: Point;
  readonly #points = [0, 0];

  constructor(point: Point) {
    this.origin = {
      x: clamp(point.x, WORLD_MIN, WORLD_MAX),
      y: clamp(point.y, WORLD_MIN, WORLD_MAX),
    };
  }

  get points(): readonly number[] {
    return this.#points;
  }

  get full(): boolean {
    return this.#points.length >= 2 * PEN.maxPoints;
  }

  sample(point: Point): boolean {
    if (this.full) return false;
    const x = clamp(
      clamp(point.x, WORLD_MIN, WORLD_MAX) - this.origin.x,
      WORLD_MIN,
      WORLD_MAX,
    );
    const y = clamp(
      clamp(point.y, WORLD_MIN, WORLD_MAX) - this.origin.y,
      WORLD_MIN,
      WORLD_MAX,
    );
    const previousX = this.#points.at(-2)!;
    const previousY = this.#points.at(-1)!;
    if (Math.hypot(x - previousX, y - previousY) < PEN.minSampleDistance)
      return false;
    this.#points.push(x, y);
    return true;
  }
}

export function strokePath(points: readonly number[]): string {
  if (points.length < 4) return "";
  const commands = [`M ${points[0]} ${points[1]}`];
  for (let i = 2; i < points.length - 2; i += 2) {
    const x = points.at(i)!;
    const y = points.at(i + 1)!;
    const nextX = points.at(i + 2)!;
    const nextY = points.at(i + 3)!;
    commands.push(`Q ${x} ${y} ${(x + nextX) / 2} ${(y + nextY) / 2}`);
  }
  commands.push(`L ${points.at(-2)} ${points.at(-1)}`);
  return commands.join(" ");
}

export function strokeBounds(stroke: NormalizedStroke): Box {
  const { x, y, points } = stroke;
  let left = points[0] ?? 0;
  let top = points[1] ?? 0;
  let right = left;
  let bottom = top;
  for (let i = 2; i < points.length; i += 2) {
    const px = points.at(i)!;
    const py = points.at(i + 1)!;
    left = Math.min(left, px);
    right = Math.max(right, px);
    top = Math.min(top, py);
    bottom = Math.max(bottom, py);
  }
  return {
    x: x + left - PEN.width / 2,
    y: y + top - PEN.width / 2,
    w: right - left + PEN.width,
    h: bottom - top + PEN.width,
  };
}
