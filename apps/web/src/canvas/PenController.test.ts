import { expect, it } from "vitest";
import { PenController, strokePath } from "./PenController";

it("thins near samples and stops at 1000 points during a 1500-point gesture", () => {
  const pen = new PenController({ x: 60, y: 120 });
  expect(pen.sample({ x: 61, y: 121 })).toBe(false);
  for (let index = 1; index < 1500; index++) {
    pen.sample({ x: 60 + index * 3, y: 120 });
  }
  expect(pen.full).toBe(true);
  expect(pen.points).toHaveLength(2000);
  expect(pen.points.slice(0, 4)).toEqual([0, 0, 3, 0]);
  expect(pen.points.slice(-2)).toEqual([2997, 0]);
  expect(strokePath(pen.points)).toMatch(/^M 0 0 Q/);
});
