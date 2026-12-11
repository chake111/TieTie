import { expect, it } from "vitest";
import * as Y from "yjs";
import {
  countRoomObjects,
  decodeReactionKey,
  encodeReactionKey,
  getRoomRoots,
  initRoomDoc,
  selectVisibleArrows,
} from "./crdt-schema.js";
import { normalizeRoom } from "./normalize.js";

it("preinitializes room roots and shares concurrent title edits and reactions", () => {
  const initial = initRoomDoc();
  const roots = getRoomRoots(initial);
  expect(initial.gc).toBe(true);
  expect(Object.keys(roots)).toEqual([
    "meta",
    "zones",
    "elements",
    "arrows",
    "strokes",
    "comments",
    "reactions",
  ]);
  const snapshot = Y.encodeStateAsUpdate(initial);
  const state = Y.encodeStateVector(initial);
  const left = new Y.Doc();
  const right = new Y.Doc();

  for (const [doc, author] of [
    [left, "A"],
    [right, "B"],
  ] as const) {
    Y.applyUpdate(doc, snapshot);
    const { meta, elements, reactions } = getRoomRoots(doc);
    expect(meta.get("schemaVersion")).toBe(1);
    const title = meta.get("title");
    expect(title).toBeInstanceOf(Y.Text);
    if (!(title instanceof Y.Text))
      throw new Error("Expected initialized title");
    title.insert(0, author);

    if (doc === left) {
      elements.set("note", new Y.Map([["type", "sticky"]]));
      doc.getMap<unknown>("reactions").set(
        encodeReactionKey({
          elementId: "note",
          emoji: "👍",
          clientId: "invalid",
        }),
        "1",
      );
      reactions.set(
        encodeReactionKey({
          elementId: "missing",
          emoji: "👍",
          clientId: author,
        }),
        1,
      );
    }
    reactions.set(
      encodeReactionKey({ elementId: "note", emoji: "👍", clientId: author }),
      1,
    );
  }

  const leftUpdate = Y.encodeStateAsUpdate(left, state);
  const rightUpdate = Y.encodeStateAsUpdate(right, state);
  Y.applyUpdate(left, rightUpdate);
  Y.applyUpdate(right, leftUpdate);
  const leftView = normalizeRoom(getRoomRoots(left));
  const rightView = normalizeRoom(getRoomRoots(right));
  expect(leftView.title).toBe(rightView.title);
  expect([...leftView.title].sort()).toEqual(["A", "B"]);
  expect(leftView.reactions).toHaveLength(2);
  expect(rightView.reactions).toHaveLength(2);
  expect(leftView.reactions.map(({ clientId }) => clientId).sort()).toEqual([
    "A",
    "B",
  ]);
  left.destroy();
  right.destroy();
  initial.destroy();
});

it("accepts only valid flat reaction keys", () => {
  const reaction = {
    elementId: "note",
    emoji: "❤️",
    clientId: "guest",
  } as const;
  expect(encodeReactionKey(reaction)).toBe("note\u001f❤️\u001fguest");
  expect(decodeReactionKey(encodeReactionKey(reaction))).toEqual(reaction);
  expect(decodeReactionKey("note\u001f?\u001fguest")).toBeUndefined();
  expect(decodeReactionKey("note\u001f👍\u001f")).toBeUndefined();
  expect(
    decodeReactionKey("note\u001f👍\u001fguest\u001fextra"),
  ).toBeUndefined();
  expect(
    decodeReactionKey("note\u001f👍\u001f" + "a".repeat(65)),
  ).toBeUndefined();
});

it("selects labeled edges before IDs and retains the opposite direction", () => {
  const room = initRoomDoc();
  const roots = getRoomRoots(room);
  roots.zones.set("zone", new Y.Map());
  roots.elements.set("one", new Y.Map([["type", "sticky"]]));
  roots.elements.set("two", new Y.Map([["type", "rect"]]));
  for (const [id, fromId, toId, label] of [
    ["a", "one", "two", "  "],
    ["d", "one", "two", "first label"],
    ["c", "one", "two", "another label"],
    ["b", "two", "one", ""],
    ["bad", "one", "zone", ""],
    ["missing", "one", "missing", ""],
    ["self", "one", "one", ""],
  ] as const) {
    roots.arrows.set(
      id,
      new Y.Map<unknown>(
        Object.entries({ fromId, toId, label: new Y.Text(label) }),
      ),
    );
  }
  const view = normalizeRoom(roots);
  expect(view.arrows.get("bad")?.dangling).toBe(true);
  expect(view.arrows.get("missing")?.dangling).toBe(true);
  expect(view.arrows.get("self")?.dangling).toBe(true);
  expect(selectVisibleArrows(view.arrows.values()).map(({ id }) => id)).toEqual(
    ["b", "c"],
  );
  expect(
    selectVisibleArrows([...view.arrows.values()].reverse()).map(
      ({ id }) => id,
    ),
  ).toEqual(["b", "c"]);
  expect(countRoomObjects(view)).toBe(7);
  room.destroy();
});
