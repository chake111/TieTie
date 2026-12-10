import { expect, it } from "vitest";
import * as Y from "yjs";
import {
  countRoomObjects,
  getRoomRoots,
  initRoomDoc,
  normalizeRoom,
} from "@tietie/shared";
import { UndoController } from "../sync/undo-controller";
import {
  addElement,
  addZone,
  compareZOrder,
  deleteSelection,
  resizeObject,
  updateObjectGeometry,
} from "./actions";

it("gates creation at 500 and retains concurrent additions until the merged count falls below the cap", () => {
  const left = initRoomDoc();
  const right = new Y.Doc();
  const baseUndo = new UndoController(left);
  const rightUndo = new UndoController(right);
  const author = {
    clientId: "visitor",
    nickname: "旅客",
    color: "indigo",
  } as const;
  const point = { x: 0, y: 0 };
  const count = (doc: Y.Doc) =>
    countRoomObjects(normalizeRoom(getRoomRoots(doc)));
  try {
    const { elements } = getRoomRoots(left);
    left.transact(() => {
      for (let index = 0; index < 499; index++) {
        elements.set(`seed-${index}`, new Y.Map([["type", "sticky"]]));
      }
    });
    const basis = Y.encodeStateVector(left);
    Y.applyUpdate(right, Y.encodeStateAsUpdate(left));
    const a = addElement(left, baseUndo, point, author, 500);
    const b = addElement(right, rightUndo, point, author, 500);
    expect(a).toBeDefined();
    expect(b).toBeDefined();
    expect(count(left)).toBe(500);
    expect(addElement(left, baseUndo, point, author, 500)).toBeUndefined();
    const aUpdate = Y.encodeStateAsUpdate(left, basis);
    const bUpdate = Y.encodeStateAsUpdate(right, basis);
    Y.applyUpdate(left, bUpdate);
    Y.applyUpdate(right, aUpdate);
    expect(count(left)).toBe(501);
    expect(count(right)).toBe(501);
    if (!a || !b) throw new Error("Expected both offline additions");
    expect(elements.has(a) && elements.has(b)).toBe(true);
    baseUndo.performCanvasAction(() => elements.delete("seed-0"));
    expect(addElement(left, baseUndo, point, author, 500)).toBeUndefined();
    baseUndo.performCanvasAction(() => elements.delete("seed-1"));
    expect(addElement(left, baseUndo, point, author, 500)).toBeDefined();
    expect(count(left)).toBe(500);
  } finally {
    baseUndo.destroy();
    rightUndo.destroy();
    left.destroy();
    right.destroy();
  }
});

it("bounds circle resizes and anchors the opposite corner when changing diameter", () => {
  const circle = { x: 200, y: 300, w: 144, h: 144 };
  expect(resizeObject(circle, -1000, -10, "nw", "circle")).toEqual({
    x: -256,
    y: -156,
    w: 600,
    h: 600,
  });
  expect(resizeObject(circle, -5, -1000, "se", "circle")).toEqual({
    x: 200,
    y: 300,
    w: 72,
    h: 72,
  });
  expect(resizeObject(circle, -60, 5, "sw", "circle")).toEqual({
    x: 140,
    y: 300,
    w: 204,
    h: 204,
  });
});

it("shares the object cap across zones and notes and undoes a zone edit on its own", () => {
  const doc = initRoomDoc();
  const undo = new UndoController(doc);
  const point = { x: 15, y: 30 };
  const getZones = () =>
    [...normalizeRoom(getRoomRoots(doc)).zones.values()].sort(compareZOrder);
  try {
    const first = addZone(doc, undo, point, 2);
    const second = addZone(doc, undo, point, 2);
    expect(getZones().map(({ id }) => id)).toEqual([first, second]);
    expect(addZone(doc, undo, point, 2)).toBeUndefined();
    expect(
      addElement(
        doc,
        undo,
        point,
        {
          clientId: "visitor",
          nickname: "旅客",
          color: "indigo",
        },
        2,
      ),
    ).toBeUndefined();
    if (!first || !second) throw new Error("Expected both zones");

    updateObjectGeometry(doc, undo, "zones", second, {
      x: 75,
      y: 30,
      w: 490,
      h: 730,
    });
    expect(getZones()[1]).toMatchObject({ x: 75, w: 490, h: 730 });
    undo.undo();
    expect(getZones()[1]).toMatchObject({ x: 15, w: 440, h: 680 });
    deleteSelection(doc, undo, { kind: "zone", id: first });
    expect(getZones().map(({ id }) => id)).toEqual([second]);
    undo.undo();
    expect(getZones().map(({ id }) => id)).toEqual([first, second]);
  } finally {
    undo.destroy();
    doc.destroy();
  }
});
