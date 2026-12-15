import { expect, it } from "vitest";
import { ViewportController } from "./ViewportController";
import type { Box } from "./actions";

function fit(boxes: readonly Box[], controls = false) {
  const room = document.createElement("div");
  room.className = "room-page";
  const stage = document.createElement("div");
  stage.getBoundingClientRect = () => new DOMRect(20, 30, 1000, 800);
  room.append(stage);
  if (controls) {
    for (const [name, y] of [
      ["room-heading", 30],
      ["zoom-controls", 680],
    ] as const) {
      const bar = document.createElement("div");
      bar.className = name;
      bar.getBoundingClientRect = () => new DOMRect(20, y, 500, 150);
      room.append(bar);
    }
  }
  const controller = new ViewportController(
    stage,
    document.createElement("div"),
    { x: 4, y: 8, zoom: 2 },
    () => {},
  );
  try {
    controller.fit(boxes);
    return controller.value;
  } finally {
    controller.destroy();
  }
}

const small = { x: 0, y: 0, w: 20, h: 20 };
const invalid = [
  { ...small, x: NaN },
  { ...small, y: Infinity },
  { ...small, w: -1 },
  { ...small, h: -1 },
  { ...small, x: 1e308, w: 1e308 },
  { ...small, y: 1e308, h: 1e308 },
];

it("resets empty selections and ignores malformed boxes", () => {
  expect(fit([])).toEqual({ x: 0, y: 0, zoom: 1 });
  expect(fit(invalid)).toEqual({ x: 0, y: 0, zoom: 1 });
  expect(fit([...invalid, small])).toEqual({ x: 490, y: 384, zoom: 1 });
});
it("centers points, clamps zoom and clears overlaid controls", () => {
  expect(
    fit([
      { x: -10, y: -20, w: 20, h: 40 },
      { x: 190, y: 80, w: 0, h: 0 },
    ]),
  ).toEqual({ x: 410, y: 364, zoom: 1 });
  expect(fit([{ ...small, w: 10000, h: 10000 }])).toEqual({
    x: -750,
    y: -856,
    zoom: 0.25,
  });
  expect(fit([{ ...small, w: 500, h: 1000 }], true)).toEqual({
    x: 381,
    y: 162,
    zoom: 0.476,
  });
});
it("keeps finite centers at extreme coordinates", () => {
  expect(fit([{ ...small, x: 1e308, y: -1e308 }])).toEqual({
    x: -1e308,
    y: 1e308,
    zoom: 1,
  });
});
it("handles more boxes than the engine argument limit", () => {
  expect(fit(Array<Box>(250000).fill(small))).toEqual({
    x: 490,
    y: 384,
    zoom: 1,
  });
});
