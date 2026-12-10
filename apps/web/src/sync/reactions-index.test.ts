import { expect, it, vi } from "vitest";
import * as Y from "yjs";
import { getRoomRoots, initRoomDoc } from "@tietie/shared";
import {
  ReactionsIndex,
  toggleReaction,
  ORIGIN_REACTION,
} from "./reactions-index";
import { UndoController } from "./undo-controller";

it("unions parallel visitors, tracks removal, and keeps reaction writes outside canvas undo", () => {
  const left = initRoomDoc();
  const right = new Y.Doc();
  const { elements } = getRoomRoots(left);
  elements.set("note", new Y.Map([["type", "sticky"]]));
  Y.applyUpdate(right, Y.encodeStateAsUpdate(left));
  const a = new UndoController(left);
  const changed = vi.fn();
  const index = new ReactionsIndex(left, changed);
  const read = () => index.snapshot.get("note")?.get("🔥");
  const origins = vi.fn();
  left.on("afterTransaction", (tx) => origins(tx.origin));
  try {
    a.performCanvasAction(() => elements.get("note")?.set("color", "green"));
    toggleReaction(left, "note", "visitor-one", "🔥");
    toggleReaction(right, "note", "visitor-two", "🔥");
    expect(origins).toHaveBeenLastCalledWith(ORIGIN_REACTION);
    Y.applyUpdate(left, Y.encodeStateAsUpdate(right));
    expect(read()).toEqual(new Set(["visitor-one", "visitor-two"]));
    expect(changed).toHaveBeenCalledTimes(2);
    expect(a.undoCount).toBe(1);
    a.undo();
    expect(elements.get("note")?.get("color")).toBeUndefined();
    expect(read()?.size).toBe(2);
    toggleReaction(left, "note", "visitor-two", "🔥");
    expect(read()).toEqual(new Set(["visitor-one"]));
    toggleReaction(left, "note", "visitor-one", "🔥");
    expect(index.snapshot.size).toBe(0);
  } finally {
    index.destroy();
    a.destroy();
    left.destroy();
    right.destroy();
  }
});
