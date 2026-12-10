import * as decoding from "lib0/decoding";
import {
  applyAwarenessUpdate,
  Awareness,
  encodeAwarenessUpdate,
  removeAwarenessStates,
} from "y-protocols/awareness";
import * as Y from "yjs";
import {
  AVATAR_TONES,
  DEFAULT_TOKENS,
  MAX_SELECTION_ITEMS,
  WORLD_MAX,
  WORLD_MIN,
  decodeUuidSelection,
  encodeUuidSelection,
  isUuid,
  sanitizeNickname,
  type AvatarColor,
} from "@tietie/shared";
import type { Point } from "../canvas/actions";
import type { Identity } from "../store/identity-store";

const FRAME_INTERVAL_MS = 83;

export interface OnlineMember {
  sessionId: number;
  nickname: string;
  color: AvatarColor;
  selectedIds: readonly string[];
}

interface Peer extends OnlineMember {
  cursor: Point | undefined;
  encodedSelection: string;
}

type CursorListener = (member: OnlineMember, cursor: Point | undefined) => void;

function position(value: unknown): Point | undefined {
  if (!value || typeof value !== "object" || !("x" in value) || !("y" in value))
    return;
  const { x, y } = value;
  if (
    typeof x !== "number" ||
    typeof y !== "number" ||
    !Number.isFinite(x) ||
    !Number.isFinite(y)
  )
    return;
  return {
    x: Math.round(Math.min(WORLD_MAX, Math.max(WORLD_MIN, x)) * 10) / 10,
    y: Math.round(Math.min(WORLD_MAX, Math.max(WORLD_MIN, y)) * 10) / 10,
  };
}

function selectionIds(encoded: string): string[] {
  try {
    return [...new Set(decodeUuidSelection(encoded))];
  } catch {
    return [];
  }
}

export class RoomAwareness {
  readonly #doc = new Y.Doc();
  readonly #awareness = new Awareness(this.#doc);
  readonly #peers = new Map<number, Peer>();
  #cursorListeners = new Set<CursorListener>();
  #identity: Identity;
  #position: Point | undefined;
  #selection = "";
  #connected = false;
  #timer: number | undefined;

  constructor(
    identity: Identity,
    private readonly send: (payload: Uint8Array) => void,
    private readonly membersChanged: (members: readonly OnlineMember[]) => void,
  ) {
    this.#identity = identity;
    this.#awareness.on("update", this.#sendLocal);
    this.#awareness.on("change", this.#updatePeers);
  }

  setConnected(connected: boolean): void {
    if (connected === this.#connected) return;
    this.#connected = connected;
    if (connected) {
      this.#publish();
    } else {
      window.clearTimeout(this.#timer);
      this.#timer = undefined;
      removeAwarenessStates(
        this.#awareness,
        [...this.#peers.keys()],
        "disconnect",
      );
      // The server can replay an unchanged clock from a peer that stayed online.
      for (const id of this.#awareness.meta.keys()) {
        if (id !== this.#doc.clientID) this.#awareness.meta.delete(id);
      }
    }
  }

  setIdentity(identity: Identity): void {
    this.#identity = identity;
    this.#schedule();
  }

  setCursor(cursor: Point | undefined): void {
    const next = position(cursor);
    if (next?.x === this.#position?.x && next?.y === this.#position?.y) return;
    this.#position = next;
    this.#schedule();
  }

  setSelection(ids: readonly string[]): void {
    const encoded = encodeUuidSelection(
      [...new Set(ids.filter(isUuid))].slice(0, MAX_SELECTION_ITEMS),
    );
    if (encoded === this.#selection) return;
    this.#selection = encoded;
    this.#schedule();
  }

  receive(payload: Uint8Array): void {
    if (!this.#connected) return;
    try {
      const decoder = decoding.createDecoder(payload);
      if (decoding.readVarUint(decoder) !== 1) return;
      if (decoding.readVarUint(decoder) === this.#doc.clientID) return;
      applyAwarenessUpdate(this.#awareness, payload, "remote");
    } catch {
      // Transient presence can resume with the next valid state.
    }
  }

  observeCursors(listener: CursorListener): () => void {
    this.#cursorListeners.add(listener);
    for (const peer of this.#peers.values()) listener(peer, peer.cursor);
    return () => {
      this.#cursorListeners.delete(listener);
    };
  }

  destroy(): void {
    this.setConnected(false);
    this.#cursorListeners.clear();
    this.#awareness.off("update", this.#sendLocal);
    this.#awareness.off("change", this.#updatePeers);
    this.#awareness.destroy();
    this.#doc.destroy();
  }

  #schedule(): void {
    if (!this.#connected || this.#timer !== undefined) return;
    this.#timer = window.setTimeout(() => {
      this.#timer = undefined;
      this.#publish();
    }, FRAME_INTERVAL_MS);
  }

  #publish(): void {
    this.#awareness.setLocalState({
      nickname: this.#identity.nickname,
      color: this.#identity.color,
      cursor: this.#position ?? null,
      selection: this.#selection,
    });
  }

  #sendLocal = (_change: unknown, origin: unknown): void => {
    if (this.#connected && origin === "local") {
      this.send(encodeAwarenessUpdate(this.#awareness, [this.#doc.clientID]));
    }
  };

  #updatePeers = ({
    added,
    updated,
    removed,
  }: {
    added: number[];
    updated: number[];
    removed: number[];
  }): void => {
    let membersChanged = false;
    for (const id of removed) {
      const peer = this.#peers.get(id);
      if (!peer) continue;
      this.#peers.delete(id);
      for (const listener of this.#cursorListeners) listener(peer, undefined);
      membersChanged = true;
    }
    for (const id of [...added, ...updated]) {
      if (id === this.#doc.clientID) continue;
      const raw = this.#awareness.getStates().get(id) as
        Record<string, unknown> | undefined;
      if (!raw) continue;
      const previous = this.#peers.get(id);
      const nickname = sanitizeNickname(raw.nickname) || "访客";
      const color =
        typeof raw.color === "string" && Object.hasOwn(AVATAR_TONES, raw.color)
          ? (raw.color as AvatarColor)
          : DEFAULT_TOKENS.avatarColor;
      const encodedSelection =
        typeof raw.selection === "string" ? raw.selection : "";
      const selectedIds =
        previous?.encodedSelection === encodedSelection
          ? previous.selectedIds
          : selectionIds(encodedSelection);
      const cursor = position(raw.cursor);
      const peer: Peer = {
        sessionId: id,
        nickname,
        color,
        cursor,
        encodedSelection,
        selectedIds,
      };
      this.#peers.set(id, peer);
      if (
        !previous ||
        nickname !== previous.nickname ||
        color !== previous.color ||
        selectedIds !== previous.selectedIds
      )
        membersChanged = true;
      if (
        !previous ||
        nickname !== previous.nickname ||
        color !== previous.color ||
        cursor?.x !== previous.cursor?.x ||
        cursor?.y !== previous.cursor?.y
      ) {
        for (const listener of this.#cursorListeners) listener(peer, cursor);
      }
    }
    if (membersChanged) this.membersChanged([...this.#peers.values()]);
  };
}
