import type * as Y from "yjs";
import { decodeReactionKey, getRoomRoots, normalizeRoom } from "@tietie/shared";

export const ORIGIN_SYSTEM_GC = Symbol("system-gc");

export function collectDanglingObjects(doc: Y.Doc): {
  arrowsRemoved: number;
  reactionsRemoved: number;
} {
  const roots = getRoomRoots(doc);
  const view = normalizeRoom(roots);
  let arrowsRemoved = 0;
  let reactionsRemoved = 0;
  doc.transact(() => {
    for (const [id, arrow] of view.arrows) {
      if (arrow.dangling) {
        roots.arrows.delete(id);
        arrowsRemoved++;
      }
    }
    for (const key of roots.reactions.keys()) {
      const reaction = decodeReactionKey(key);
      if (reaction && !roots.elements.has(reaction.elementId)) {
        roots.reactions.delete(key);
        reactionsRemoved++;
      }
    }
  }, ORIGIN_SYSTEM_GC);
  return { arrowsRemoved, reactionsRemoved };
}
