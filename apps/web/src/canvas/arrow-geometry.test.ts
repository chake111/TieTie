import { expect, it } from "vitest";
import { arrowGeometry, type ArrowEndpoint } from "./arrow-geometry";

const left: ArrowEndpoint = { x: 100, y: 100, w: 100, h: 100, type: "circle" };
const right: ArrowEndpoint = { ...left, x: 210, type: "rect" };

it("keeps opposite midpoints separated and skips coincident centers", () => {
  expect(arrowGeometry(left, left, true)).toBeUndefined();
  const forward = arrowGeometry(left, right, true);
  const reverse = arrowGeometry(right, left, true);
  expect(forward?.midpoint).toEqual({ x: 205, y: 174 });
  expect(reverse?.midpoint).toEqual({ x: 205, y: 126 });
  expect(forward?.path).toMatch(/^M 200 150 /);
});

it("attaches the diagonal path to the circumference of a circle", () => {
  const geometry = arrowGeometry(left, { ...right, y: 210 }, false);
  const [, x, y] = geometry?.path.split(" ") ?? [];
  expect(Math.hypot(Number(x) - 150, Number(y) - 150)).toBeCloseTo(50);
});
