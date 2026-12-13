import { expect, it } from "vitest";
import * as Y from "yjs";
import {
  countRoomObjects,
  encodeReactionKey,
  getRoomRoots,
  initRoomDoc,
  normalizeRoom,
} from "@tietie/shared";
import { addArrow, addElement } from "../canvas/actions";
import { duplicateObjects } from "./duplicate";
import { UndoController } from "./undo-controller";

it("blocks a three-object copy with two slots and otherwise copies the internal link in one step", () => {
  const doc = initRoomDoc();
  const undo = new UndoController(doc);
  const roots = getRoomRoots(doc);
  const author = {
    clientId: "creator",
    nickname: "雪松",
    color: "indigo",
  } as const;
  const copier = {
    clientId: "copier",
    nickname: "云杉",
    color: "emerald",
  } as const;
  const view = () => normalizeRoom(roots);
  try {
    const left = addElement(doc, undo, { x: 49_990, y: 100 }, author, 500);
    const right = addElement(doc, undo, { x: 300, y: 200 }, author, 500);
    const outside = addElement(
      doc,
      undo,
      { x: 800, y: 200 },
      author,
      500,
      "rect",
    );
    if (!left || !right || !outside)
      throw new Error("Expected fixture elements");
    const internal = addArrow(doc, undo, left, right, 500);
    expect(internal).toBeDefined();
    expect(addArrow(doc, undo, right, outside, 500)).toBeDefined();
    doc.transact(() => {
      roots.reactions.set(
        encodeReactionKey({
          elementId: left,
          emoji: "🔥",
          clientId: author.clientId,
        }),
        1,
      );
      for (let i = 0; i < 493; i++) {
        roots.elements.set(`filler-${i}`, new Y.Map([["type", "sticky"]]));
      }
    });
    expect(countRoomObjects(view())).toBe(498);
    const history = undo.undoCount;
    const ids = new Set([left, right]);
    expect(duplicateObjects(doc, undo, ids, copier, 500)).toBeUndefined();
    expect(undo.undoCount).toBe(history);
    expect(countRoomObjects(view())).toBe(498);

    roots.elements.delete("filler-0");
    const copies = duplicateObjects(doc, undo, ids, copier, 500);
    expect(copies).toHaveLength(2);
    expect(undo.undoCount).toBe(history + 1);
    const [newLeft, newRight] = copies!;
    const snapshot = view();
    expect(countRoomObjects(snapshot)).toBe(500);
    expect(snapshot.elements.get(left)?.avatarColor).toBe(author.color);
    expect(snapshot.elements.get(outside)?.avatarColor).toBeUndefined();
    expect(snapshot.elements.get(newLeft!)).toMatchObject({
      x: 50_000,
      y: 124,
      authorId: copier.clientId,
      authorName: copier.nickname,
      avatarColor: copier.color,
    });
    expect(snapshot.arrows.size).toBe(3);
    expect(
      [...snapshot.arrows.values()].find(({ fromId }) => fromId === newLeft)
        ?.toId,
    ).toBe(newRight);
    expect(snapshot.reactions).toEqual([
      { elementId: left, emoji: "🔥", clientId: author.clientId },
    ]);
    undo.undo();
    expect(countRoomObjects(view())).toBe(497);
  } finally {
    undo.destroy();
    doc.destroy();
  }
});
