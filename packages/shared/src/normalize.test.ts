import { expect, it } from "vitest";
import * as Y from "yjs";
import { getRoomRoots, initRoomDoc } from "./crdt-schema.js";
import { normalizeRoom } from "./normalize.js";

it("projects all fields using only permitted tokens and bounded text and geometry", () => {
  const room = initRoomDoc();
  const roots = getRoomRoots(room);
  const object = (fields: Record<string, unknown>) =>
    new Y.Map(Object.entries(fields));
  roots.zones.set(
    "zone",
    object({
      color: "unknown",
      x: -99_000,
      y: Infinity,
      w: null,
      h: 12,
      zIndex: NaN,
      title: new Y.Text("  "),
    }),
  );
  roots.elements.set(
    "sticky",
    object({
      id: "ignored",
      type: "sticky",
      x: "300",
      y: 61_000,
      w: Infinity,
      h: 9000,
      color: "white",
      fontSize: 22,
      zIndex: -2,
      authorId: "guest",
      authorName: "甲\u202e\u0000乙",
      avatarColor: "unknown",
      text: new Y.Text("🙂".repeat(8_001)),
    }),
  );
  roots.elements.set(
    "circle",
    object({
      type: "circle",
      w: 800,
      h: 499,
      color: ["yellow"],
      text: new Y.Text("字".repeat(1001)),
    }),
  );
  roots.elements.set("circle-default", object({ type: "circle", w: NaN }));
  roots.elements.set(
    "rect",
    object({ type: "rect", w: 1, h: 10, color: "pink", text: 42 }),
  );
  roots.elements.set("invalid", object({ type: "unsupported" }));
  roots.comments.set(
    "comment",
    object({
      x: Infinity,
      y: -50001,
      authorId: 314,
      authorName: " a ",
      avatarColor: "unknown",
      createdAt: Infinity,
      text: new Y.Text("字".repeat(8001)),
    }),
  );
  roots.arrows.set(
    "arrow",
    object({
      fromId: "sticky",
      toId: "circle",
      color: 7,
      style: "unknown",
      label: new Y.Text("🙂".repeat(101)),
    }),
  );

  const view = normalizeRoom(roots);
  expect(view.zones.get("zone")).toEqual({
    id: "zone",
    color: "slate",
    x: -50_000,
    y: 0,
    w: 440,
    h: 180,
    zIndex: 0,
    title: "未命名分区",
  });
  expect(view.elements.get("sticky")).toEqual({
    id: "sticky",
    type: "sticky",
    x: 0,
    y: 50_000,
    w: 185,
    h: 1200,
    color: "yellow",
    fontSize: "md",
    zIndex: -2,
    authorId: "guest",
    authorName: "甲乙",
    text: "🙂".repeat(8000),
  });
  expect(view.elements.get("sticky")?.avatarColor).toBeUndefined();
  expect(view.elements.get("circle")).toMatchObject({
    w: 499,
    h: 499,
    color: "white",
    text: "字".repeat(1000),
  });
  expect(view.elements.get("circle-default")).toMatchObject({ w: 128, h: 128 });
  expect(view.elements.get("rect")).toMatchObject({
    w: 80,
    h: 56,
    color: "pink",
    text: "",
  });
  expect(view.elements.has("invalid")).toBe(false);
  expect(view.comments.get("comment")).toEqual({
    id: "comment",
    x: 0,
    y: -50_000,
    authorId: "",
    authorName: "a",
    avatarColor: "indigo",
    createdAt: 0,
    text: "字".repeat(8000),
  });
  expect(view.arrows.get("arrow")).toEqual({
    id: "arrow",
    fromId: "sticky",
    toId: "circle",
    color: "indigo",
    style: "solid",
    label: "🙂".repeat(101),
    dangling: false,
  });
  expect(roots.elements.get("sticky")?.get("color")).toBe("white");
  room.destroy();
});

it("filters invalid coordinate pairs before clamping and taking the first 1000", () => {
  const room = initRoomDoc();
  const roots = getRoomRoots(room);
  roots.strokes.set(
    "stroke",
    new Y.Map<unknown>([
      ["x", NaN],
      ["y", 60_000],
      ["color", "unsupported"],
      [
        "points",
        [
          Infinity,
          1,
          -52_000,
          60_000,
          ...Array.from({ length: 1001 }, (_, i) => [i, -i]).flat(),
          99,
        ],
      ],
    ]),
  );
  roots.strokes.set("single", new Y.Map<unknown>([["points", [3, 4, 1]]]));
  roots.strokes.set("invalid", new Y.Map<unknown>([["points", "no"]]));
  const view = normalizeRoom(roots);
  const stroke = view.strokes.get("stroke");
  expect(stroke).toMatchObject({ id: "stroke", x: 0, y: 50_000, color: "ink" });
  expect(stroke?.points).toHaveLength(2_000);
  expect(stroke?.points.slice(0, 2)).toEqual([-50_000, 50_000]);
  expect(stroke?.points.slice(-2)).toEqual([998, -998]);
  expect([...view.strokes.keys()]).toEqual(["stroke"]);
  room.destroy();
});
