import { expect, it } from "vitest";
import * as Y from "yjs";
import { encodeReactionKey, getRoomRoots, initRoomDoc } from "@tietie/shared";
import { collectDanglingObjects, ORIGIN_SYSTEM_GC } from "./dangling-gc.js";

it("removes dangling links and orphan reactions in one local transaction", () => {
  const doc = initRoomDoc();
  const roots = getRoomRoots(doc);
  roots.elements.set("note", new Y.Map([["type", "sticky"]]));
  roots.elements.set("shape", new Y.Map([["type", "circle"]]));
  roots.zones.set("zone", new Y.Map());
  const arrow = (toId: string) =>
    new Y.Map([
      ["fromId", "note"],
      ["toId", toId],
    ]);
  roots.arrows.set("valid", arrow("shape"));
  roots.arrows.set("missing", arrow("lost"));
  roots.arrows.set("zone", arrow("zone"));
  roots.arrows.set("self", arrow("note"));
  const valid = encodeReactionKey({
    elementId: "note",
    emoji: "👍",
    clientId: "guest",
  });
  roots.reactions.set(valid, 1);
  roots.reactions.set(
    encodeReactionKey({ elementId: "lost", emoji: "👍", clientId: "guest" }),
    1,
  );
  const origins: unknown[] = [];
  doc.on("update", (_update: Uint8Array, origin: unknown) =>
    origins.push(origin),
  );

  expect(collectDanglingObjects(doc)).toEqual({
    arrowsRemoved: 3,
    reactionsRemoved: 1,
  });
  expect([...roots.arrows.keys()]).toEqual(["valid"]);
  expect([...roots.reactions.keys()]).toEqual([valid]);
  expect(roots.elements.size).toBe(2);
  expect(roots.zones.size).toBe(1);
  expect(collectDanglingObjects(doc)).toEqual({
    arrowsRemoved: 0,
    reactionsRemoved: 0,
  });
  expect(origins).toEqual([ORIGIN_SYSTEM_GC]);
  doc.destroy();
});
