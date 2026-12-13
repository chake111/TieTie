import { expect, it } from "vitest";
import * as Y from "yjs";
import {
  countRoomObjects,
  getRoomRoots,
  initRoomDoc,
  normalizeRoom,
  selectVisibleArrows,
} from "@tietie/shared";
import { UndoController } from "../sync/undo-controller";
import {
  addArrow,
  addComment,
  addElement,
  addZone,
  changeElementFontSize,
  changeObjectColor,
  compareZOrder,
  deleteSelection,
  moveObjects,
  resizeObject,
  updateObjectGeometry,
  zoneBounds,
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

it("keeps empty comment drafts out of the document and records one action for a valid comment", () => {
  const doc = initRoomDoc();
  const undo = new UndoController(doc);
  const author = {
    clientId: "visitor",
    nickname: "旅客",
    color: "emerald",
  } as const;
  try {
    expect(
      addComment(doc, undo, { x: 0, y: 0 }, " \n\t", author, 500),
    ).toBeUndefined();
    expect(getRoomRoots(doc).comments.size).toBe(0);
    expect(undo.undoCount).toBe(0);
    const body = "字".repeat(1999) + "😀😀";
    const id = addComment(doc, undo, { x: 15, y: 20 }, body, author, 500);
    const view = normalizeRoom(getRoomRoots(doc));
    expect(view.comments.get(id!)).toMatchObject({
      text: "字".repeat(1999) + "😀",
      authorName: "旅客",
      avatarColor: "emerald",
      x: 15,
      y: 20,
    });
    expect(undo.undoCount).toBe(1);
    undo.undo();
    expect(getRoomRoots(doc).comments.size).toBe(0);
  } finally {
    undo.destroy();
    doc.destroy();
  }
});

it("deletes every merged arrow in the selected direction and restores them in one undo", () => {
  const left = initRoomDoc();
  const right = new Y.Doc();
  const a = new UndoController(left);
  const b = new UndoController(right);
  const author = {
    clientId: "visitor",
    nickname: "旅客",
    color: "indigo",
  } as const;
  try {
    const start = addElement(left, a, { x: 0, y: 0 }, author, 500);
    const end = addElement(left, a, { x: 250, y: 0 }, author, 500, "circle");
    if (!start || !end) throw new Error("Expected both endpoints");
    expect(addArrow(left, a, start, end, 500)).toBeDefined();
    expect(addArrow(left, a, start, end, 500)).toBeUndefined();
    expect(addArrow(left, a, start, start, 500)).toBeUndefined();
    Y.applyUpdate(right, Y.encodeStateAsUpdate(left));
    expect(addArrow(left, a, end, start, 500)).toBeDefined();
    expect(addArrow(right, b, end, start, 500)).toBeDefined();
    Y.applyUpdate(left, Y.encodeStateAsUpdate(right));
    const { arrows } = getRoomRoots(left);
    expect(arrows.size).toBe(3);
    const visible = () =>
      selectVisibleArrows(normalizeRoom(getRoomRoots(left)).arrows.values());
    expect(visible()).toHaveLength(2);
    const reverse = visible().find(({ fromId }) => fromId === end);
    if (!reverse) throw new Error("Expected the reverse arrow");
    deleteSelection(left, a, { kind: "arrow", id: reverse.id });
    expect(arrows.size).toBe(1);
    expect(visible()).toHaveLength(1);
    a.undo();
    expect(arrows.size).toBe(3);
    expect(visible()).toHaveLength(2);
  } finally {
    a.destroy();
    b.destroy();
    left.destroy();
    right.destroy();
  }
});

it("preserves a peer's coordinate during a group drag and ignores a return to the start", () => {
  const doc = initRoomDoc();
  const undo = new UndoController(doc);
  const peer = new Y.Doc();
  const { elements } = getRoomRoots(doc);
  const original = new Map([
    ["a", { x: 100, y: 200 }],
    ["b", { x: 300, y: 400 }],
  ]);
  try {
    for (const [id, { x, y }] of original)
      elements.set(
        id,
        new Y.Map<unknown>([
          ["x", x],
          ["y", y],
        ]),
      );
    const before = Y.encodeStateVector(doc);
    Y.applyUpdate(peer, Y.encodeStateAsUpdate(doc));
    getRoomRoots(peer).elements.get("a")?.set("y", 280);
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(peer, before));

    moveObjects(doc, undo, original, original);
    expect(elements.get("a")?.get("y")).toBe(280);
    expect(undo.undoCount).toBe(0);

    moveObjects(
      doc,
      undo,
      new Map([
        ["a", { x: 120, y: 200 }],
        ["b", { x: 320, y: 400 }],
      ]),
      original,
    );
    expect(elements.get("a")?.toJSON()).toEqual({ x: 120, y: 280 });
    expect(elements.get("b")?.toJSON()).toEqual({ x: 320, y: 400 });
    expect(undo.undoCount).toBe(1);
    undo.undo();
    expect(elements.get("a")?.toJSON()).toEqual({ x: 100, y: 280 });
    expect(elements.get("b")?.toJSON()).toEqual({ x: 300, y: 400 });
  } finally {
    peer.destroy();
    undo.destroy();
    doc.destroy();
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

it("uses the same zone size limits in every drawing direction", () => {
  const start = { x: 500, y: 500 };
  expect(zoneBounds(start, { x: 490, y: 900 })).toEqual({
    x: 260,
    y: 500,
    w: 240,
    h: 400,
  });
  expect(zoneBounds(start, { x: 1000, y: 490 })).toEqual({
    x: 500,
    y: 320,
    w: 500,
    h: 180,
  });
  expect(zoneBounds(start, { x: -9000, y: -7000 })).toEqual({
    x: -3500,
    y: -3500,
    w: 4000,
    h: 4000,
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

    const original = getZones()[1]!;
    updateObjectGeometry(doc, undo, "zones", second, original, {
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

it("keeps text edits active while tracking note color and font as separate undo steps", () => {
  const doc = initRoomDoc();
  const undo = new UndoController(doc);
  try {
    const id = addElement(
      doc,
      undo,
      { x: 48, y: 90 },
      {
        clientId: "visitor",
        nickname: "旅客",
        color: "indigo",
      },
      500,
    )!;
    const note = getRoomRoots(doc).elements.get(id)!;
    const originalColor = note.get("color");
    const originalSize = note.get("fontSize");
    const edit = undo.enterTextEdit({ root: "elements", id })!;
    edit.change((text) => text.insert(0, "周"));
    changeObjectColor(doc, undo, "elements", id, "pink");
    changeElementFontSize(doc, undo, id, "lg");
    expect(undo.isEditing).toBe(true);
    expect(edit.change((text) => text.insert(1, "五"))).toBe(true);
    expect(edit.text.toString()).toBe("周五");
    edit.finish();
    expect(undo.undo()).toBe(true);
    expect(edit.text.toString()).toBe("");
    expect(note.get("color")).toBe("pink");
    expect(note.get("fontSize")).toBe("lg");
    expect(undo.undo()).toBe(true);
    expect(note.get("fontSize")).toBe(originalSize);
    expect(undo.undo()).toBe(true);
    expect(note.get("color")).toBe(originalColor);
    expect(undo.redo()).toBe(true);
    expect(undo.redo()).toBe(true);
    expect(undo.redo()).toBe(true);
    expect(edit.text.toString()).toBe("周五");
  } finally {
    undo.destroy();
    doc.destroy();
  }
});
