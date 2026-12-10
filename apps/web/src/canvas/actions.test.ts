import { expect, it } from "vitest";
import * as Y from "yjs";
import {
  countRoomObjects,
  getRoomRoots,
  initRoomDoc,
  normalizeRoom,
} from "@tietie/shared";
import { UndoController } from "../sync/undo-controller";
import { addNote } from "./actions";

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
    const a = addNote(left, baseUndo, point, author, 500);
    const b = addNote(right, rightUndo, point, author, 500);
    expect(a).toBeDefined();
    expect(b).toBeDefined();
    expect(count(left)).toBe(500);
    expect(addNote(left, baseUndo, point, author, 500)).toBeUndefined();
    const aUpdate = Y.encodeStateAsUpdate(left, basis);
    const bUpdate = Y.encodeStateAsUpdate(right, basis);
    Y.applyUpdate(left, bUpdate);
    Y.applyUpdate(right, aUpdate);
    expect(count(left)).toBe(501);
    expect(count(right)).toBe(501);
    if (!a || !b) throw new Error("Expected both offline additions");
    expect(elements.has(a) && elements.has(b)).toBe(true);
    baseUndo.performCanvasAction(() => elements.delete("seed-0"));
    expect(addNote(left, baseUndo, point, author, 500)).toBeUndefined();
    baseUndo.performCanvasAction(() => elements.delete("seed-1"));
    expect(addNote(left, baseUndo, point, author, 500)).toBeDefined();
    expect(count(left)).toBe(500);
  } finally {
    baseUndo.destroy();
    rightUndo.destroy();
    left.destroy();
    right.destroy();
  }
});
