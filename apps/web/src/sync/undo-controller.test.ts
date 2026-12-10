import { afterEach, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { encodeReactionKey, getRoomRoots, initRoomDoc } from "@tietie/shared";
import { UndoController } from "./undo-controller";

const target = { root: "elements", id: "note" } as const;
const docs: Y.Doc[] = [];
const histories: UndoController[] = [];

function makeNote(text = "ABC") {
  return new Y.Map<unknown>([
    ["type", "sticky"],
    ["color", "yellow"],
    ["text", new Y.Text(text)],
  ]);
}

function makeRoom() {
  const doc = initRoomDoc();
  docs.push(doc);
  const { elements, arrows } = getRoomRoots(doc);
  elements.set("note", makeNote());
  elements.set("peer", makeNote("peer"));
  arrows.set(
    "link",
    new Y.Map([
      ["fromId", "note"],
      ["toId", "peer"],
    ]),
  );
  const controller = new UndoController(doc);
  histories.push(controller);
  return { doc, controller, elements, arrows };
}

function peerOf(doc: Y.Doc) {
  const peer = new Y.Doc();
  docs.push(peer);
  Y.applyUpdate(peer, Y.encodeStateAsUpdate(doc));
  return peer;
}

function textAt(doc: Y.Doc) {
  return getRoomRoots(doc).elements.get("note")?.get("text")?.toString();
}

function session(controller: UndoController) {
  const edit = controller.enterTextEdit(target);
  if (!edit) throw new Error("Expected text session");
  return edit;
}

afterEach(() => {
  for (const controller of histories.splice(0)) controller.destroy();
  for (const doc of docs.splice(0)) doc.destroy();
  vi.useRealTimers();
});

it("isolates later text sessions and preserves concurrent characters through grouped deletion and restoration", () => {
  const { doc, controller, elements, arrows } = makeRoom();
  const peer = peerOf(doc);
  const peerController = new UndoController(peer);
  histories.push(peerController);
  const basis = Y.encodeStateVector(doc);
  const first = session(controller);
  const remote = session(peerController);
  first.change((text) => text.insert(0, "1"));
  remote.change((text) => text.insert(text.length, "2"));
  const localUpdate = Y.encodeStateAsUpdate(doc, basis);
  const remoteUpdate = Y.encodeStateAsUpdate(peer, basis);
  Y.applyUpdate(doc, remoteUpdate);
  Y.applyUpdate(peer, localUpdate);
  expect(textAt(doc)).toBe("1ABC2");
  expect(textAt(peer)).toBe("1ABC2");
  first.finish();
  remote.finish();

  const second = session(controller);
  second.change((text) => text.insert(0, "X"));
  expect(controller.undo()).toBe(true);
  expect(controller.undo()).toBe(false);
  expect(textAt(doc)).toBe("1ABC2");
  second.finish();
  expect(controller.undoCount).toBe(1);

  controller.performCanvasAction(() => {
    elements.delete("note");
    arrows.delete("link");
  });
  getRoomRoots(peer).elements.set("third", makeNote());
  Y.applyUpdate(doc, Y.encodeStateAsUpdate(peer, Y.encodeStateVector(doc)));
  expect(controller.undo()).toBe(true);
  expect(textAt(doc)).toBe("1ABC2");
  expect(arrows.has("link")).toBe(true);
  expect(elements.has("third")).toBe(true);

  expect(controller.undo()).toBe(true);
  expect(textAt(doc)).toBe("ABC2");
});

it("keeps redo after a net-zero text session spanning the capture timeout", () => {
  vi.useFakeTimers();
  const { controller, elements, doc } = makeRoom();
  controller.performCanvasAction(() =>
    elements.get("note")?.set("color", "pink"),
  );
  expect(controller.undo()).toBe(true);

  const edit = session(controller);
  edit.change((text) => text.insert(0, "X"));
  vi.advanceTimersByTime(501);
  edit.change((text) => text.delete(0, 1));
  edit.finish();

  expect(textAt(doc)).toBe("ABC");
  expect(controller.undoCount).toBe(0);
  expect(controller.redoCount).toBe(1);
  expect(controller.redo()).toBe(true);
  expect(elements.get("note")?.get("color")).toBe("pink");
});

it("skips a remotely deleted canvas operation and reverses mixed steps in chronological order", () => {
  vi.useFakeTimers();
  const { doc, controller, elements } = makeRoom();
  controller.performCanvasAction(() =>
    elements.get("note")?.set("color", "pink"),
  );
  const edit = session(controller);
  edit.change((text) => text.insert(0, "1"));
  vi.advanceTimersByTime(501);
  edit.change((text) => text.insert(text.length, "2"));
  edit.finish();

  controller.performCanvasAction(() => elements.set("latest", makeNote("new")));
  const peer = peerOf(doc);
  getRoomRoots(peer).elements.delete("latest");
  Y.applyUpdate(doc, Y.encodeStateAsUpdate(peer, Y.encodeStateVector(doc)));
  expect(controller.undo()).toBe(true);
  expect(textAt(doc)).toBe("ABC");
  expect(elements.get("note")?.get("color")).toBe("pink");
  expect(controller.undo()).toBe(true);
  expect(elements.get("note")?.get("color")).toBe("yellow");

  expect(controller.redo()).toBe(true);
  expect(elements.get("note")?.get("color")).toBe("pink");
  expect(controller.redo()).toBe(true);
  expect(textAt(doc)).toBe("1ABC2");
  expect(controller.redo()).toBe(false);
  expect(elements.has("latest")).toBe(false);
});

it("keeps earlier text and color steps after restoring a deleted node", () => {
  const { controller, elements, arrows, doc } = makeRoom();
  controller.performCanvasAction(() =>
    elements.get("note")?.set("color", "pink"),
  );
  const edit = session(controller);
  edit.change((text) => text.insert(0, "X"));
  edit.finish();
  controller.performCanvasAction(() => {
    elements.delete("note");
    arrows.delete("link");
  });

  expect(controller.undo()).toBe(true);
  expect(arrows.has("link")).toBe(true);
  expect(textAt(doc)).toBe("XABC");
  expect(controller.undo()).toBe(true);
  expect(textAt(doc)).toBe("ABC");
  expect(controller.undo()).toBe(true);
  expect(elements.get("note")?.get("color")).toBe("yellow");
});

it("closes an active session when a remote peer removes its target", () => {
  const { doc, controller, elements } = makeRoom();
  const removed = vi.fn();
  const edit = controller.enterTextEdit(target, removed);
  if (!edit) throw new Error("Expected session");
  edit.change((text) => text.insert(0, "X"));
  const peer = peerOf(doc);
  getRoomRoots(peer).elements.delete("note");
  Y.applyUpdate(doc, Y.encodeStateAsUpdate(peer, Y.encodeStateVector(doc)));

  expect(removed).toHaveBeenCalledOnce();
  expect(controller.isEditing).toBe(false);
  expect(edit.change((text) => text.insert(0, "late"))).toBe(false);
  expect(controller.undo()).toBe(false);
  expect(elements.has("note")).toBe(false);
  expect(controller.undoCount).toBe(0);
});

it("retains 100 logical steps and excludes the independent reaction map", () => {
  const { controller, elements, doc } = makeRoom();
  const reaction = encodeReactionKey({
    elementId: "note",
    emoji: "👍",
    clientId: "guest",
  });
  expect(
    controller.performCanvasAction(() =>
      getRoomRoots(doc).reactions.set(reaction, 1),
    ),
  ).toBe(false);
  for (let index = 0; index <= 100; index++) {
    controller.performCanvasAction(() =>
      elements.set(`note-${index}`, makeNote()),
    );
  }
  expect(controller.undoCount).toBe(100);
  for (let index = 0; index < 100; index++)
    expect(controller.undo()).toBe(true);
  expect(controller.undo()).toBe(false);
  expect(elements.has("note-0")).toBe(true);
  expect(getRoomRoots(doc).reactions.get(reaction)).toBe(1);
});
