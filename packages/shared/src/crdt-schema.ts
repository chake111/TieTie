import * as Y from "yjs";
import type { NormalizedArrow, NormalizedRoom } from "./normalize.js";
import { REACTION_EMOJIS, type ReactionEmoji } from "./tokens.js";

export const schemaVersion = 1;
const REACTION_SEPARATOR = "\u001f";
const reactionEmojis: ReadonlySet<string> = new Set(REACTION_EMOJIS);

export interface RoomRoots {
  readonly meta: Y.Map<unknown>;
  readonly zones: Y.Map<Y.Map<unknown>>;
  readonly elements: Y.Map<Y.Map<unknown>>;
  readonly arrows: Y.Map<Y.Map<unknown>>;
  readonly strokes: Y.Map<Y.Map<unknown>>;
  readonly comments: Y.Map<Y.Map<unknown>>;
  readonly reactions: Y.Map<1>;
}

export function getRoomRoots(doc: Y.Doc): RoomRoots {
  return {
    meta: doc.getMap("meta"),
    zones: doc.getMap("zones"),
    elements: doc.getMap("elements"),
    arrows: doc.getMap("arrows"),
    strokes: doc.getMap("strokes"),
    comments: doc.getMap("comments"),
    reactions: doc.getMap("reactions"),
  };
}

export function initRoomDoc(): Y.Doc {
  const doc = new Y.Doc({ gc: true });
  const { meta } = getRoomRoots(doc);
  doc.transact(() => {
    meta.set("schemaVersion", schemaVersion);
    meta.set("title", new Y.Text());
  });
  return doc;
}

export interface ReactionKey {
  readonly elementId: string;
  readonly emoji: ReactionEmoji;
  readonly clientId: string;
}

export function encodeReactionKey(reaction: ReactionKey): string {
  const key = [reaction.elementId, reaction.emoji, reaction.clientId].join(
    REACTION_SEPARATOR,
  );
  if (!decodeReactionKey(key)) throw new RangeError("Invalid reaction key");
  return key;
}

export function decodeReactionKey(key: string): ReactionKey | undefined {
  const [elementId, emoji, clientId, extra] = key.split(REACTION_SEPARATOR, 4);
  if (
    !elementId ||
    !emoji ||
    !clientId ||
    clientId.length > 64 ||
    extra !== undefined
  ) {
    return undefined;
  }
  if (!reactionEmojis.has(emoji)) return undefined;
  return { elementId, emoji: emoji as ReactionEmoji, clientId };
}

export function countRoomObjects(room: NormalizedRoom): number {
  let count =
    room.zones.size +
    room.elements.size +
    room.strokes.size +
    room.comments.size;
  for (const arrow of room.arrows.values()) {
    if (!arrow.dangling) count++;
  }
  return count;
}

export function selectVisibleArrows(
  arrows: Iterable<NormalizedArrow>,
): NormalizedArrow[] {
  const byDirection = new Map<string, NormalizedArrow>();
  for (const arrow of arrows) {
    if (arrow.dangling) continue;
    const key = `${arrow.fromId}->${arrow.toId}`;
    const current = byDirection.get(key);
    const labeled = arrow.label.trim() !== "";
    const currentLabeled = Boolean(current?.label.trim());
    if (
      !current ||
      (labeled === currentLabeled ? arrow.id < current.id : labeled)
    ) {
      byDirection.set(key, arrow);
    }
  }
  return [...byDirection.values()].sort((a, b) =>
    a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
  );
}
