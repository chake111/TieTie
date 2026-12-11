import type * as Y from "yjs";
import {
  decodeReactionKey,
  encodeReactionKey,
  getRoomRoots,
  type ReactionEmoji,
  type ReactionKey,
} from "@tietie/shared";

export const ORIGIN_REACTION = Symbol("reaction");
export type ElementReactions = ReadonlyMap<ReactionEmoji, ReadonlySet<string>>;
export type ReactionDirectory = ReadonlyMap<string, ElementReactions>;
export type ReactionBurst = Pick<ReactionKey, "elementId" | "emoji"> & {
  id: number;
};

export function toggleReaction(
  doc: Y.Doc,
  elementId: string,
  clientId: string,
  emoji: ReactionEmoji,
): void {
  const { elements, reactions } = getRoomRoots(doc);
  if (!elements.has(elementId)) return;
  const key = encodeReactionKey({ elementId, clientId, emoji });
  doc.transact(() => {
    if (reactions.get(key) === 1) reactions.delete(key);
    else reactions.set(key, 1);
  }, ORIGIN_REACTION);
}

export class ReactionsIndex {
  readonly #reactions: Y.Map<1>;
  readonly #live = new Map<string, Map<ReactionEmoji, Set<string>>>();
  #snapshot: ReactionDirectory = new Map();

  constructor(
    doc: Y.Doc,
    private readonly onChange: (
      snapshot: ReactionDirectory,
      added: readonly ReactionKey[],
    ) => void,
  ) {
    this.#reactions = getRoomRoots(doc).reactions;
    this.#sync(this.#reactions.keys(), false);
    this.#reactions.observe(this.#observe);
  }

  get snapshot(): ReactionDirectory {
    return this.#snapshot;
  }

  destroy(): void {
    this.#reactions.unobserve(this.#observe);
  }

  #observe = (event: Y.YMapEvent<1>): void => {
    this.#sync(event.keysChanged, true);
  };

  #sync(keys: Iterable<string>, report: boolean): void {
    const dirty = new Set<string>();
    const added: ReactionKey[] = [];
    for (const key of keys) {
      const reaction = decodeReactionKey(key);
      if (!reaction) continue;
      const { elementId, emoji, clientId } = reaction;
      const entries =
        this.#live.get(elementId) ?? new Map<ReactionEmoji, Set<string>>();
      const people = entries.get(emoji) ?? new Set<string>();
      if (this.#reactions.get(key) === 1) {
        if (people.has(clientId)) continue;
        people.add(clientId);
        entries.set(emoji, people);
        this.#live.set(elementId, entries);
        if (report) added.push(reaction);
      } else {
        if (!people.delete(clientId)) continue;
        if (!people.size) entries.delete(emoji);
        if (!entries.size) this.#live.delete(elementId);
      }
      dirty.add(elementId);
    }
    if (!dirty.size) return;
    const snapshot = new Map(this.#snapshot);
    for (const elementId of dirty) {
      const entries = this.#live.get(elementId);
      if (!entries) snapshot.delete(elementId);
      else
        snapshot.set(
          elementId,
          new Map(
            [...entries].map(([emoji, people]) => [emoji, new Set(people)]),
          ),
        );
    }
    this.#snapshot = snapshot;
    if (report) this.onChange(snapshot, added);
  }
}
