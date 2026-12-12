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
  FrameType,
  MAX_SELECTION_ITEMS,
  WORLD_MAX,
  WORLD_MIN,
  decodeUuidSelection,
  encodeUuidSelection,
  isUuid,
  sanitizeNickname,
  type AvatarColor,
  type CursorFrame,
} from "@tietie/shared";
import type { Point } from "../canvas/actions";
import type { Identity } from "../store/identity-store";

const FRAME_INTERVAL_MS = 83;
const FULL_REFRESH_MS = 15_000;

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
  #base: { clock: number; sentAt: number } | undefined;

  constructor(
    identity: Identity,
    private readonly send: (payload: Uint8Array) => void,
    private readonly membersChanged: (members: readonly OnlineMember[]) => void,
    private readonly sendCursor?: (frame: CursorFrame) => boolean,
  ) {
    this.#identity = identity;
    this.#awareness.on("update", this.#sendLocal);
    this.#awareness.on("change", this.#updatePeers);
  }

  setConnected(connected: boolean): void {
    if (connected === this.#connected) return;
    this.#connected = connected;
    this.#base = undefined;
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

  receiveCursor(frame: CursorFrame): void {
    const peer = this.#peers.get(frame.clientId);
    const meta = this.#awareness.meta.get(frame.clientId);
    const state = this.#awareness.getStates().get(frame.clientId);
    // A late joiner's replay may already be newer than the sender's base clock.
    if (
      !this.#connected ||
      !peer ||
      !state ||
      !meta ||
      meta.clock < frame.baseClock ||
      meta.clock >= frame.clock
    )
      return;
    // Mirror the remote Yjs clock and timeout without serializing up to 500 IDs.
    // Keep the stored position current for the next full-state comparison.
    meta.clock = frame.clock;
    meta.lastUpdated = Date.now();
    state.cursor = frame.cursor;
    if (peer.cursor?.x === frame.cursor.x && peer.cursor.y === frame.cursor.y)
      return;
    const next = { ...peer, cursor: frame.cursor };
    this.#peers.set(frame.clientId, next);
    for (const listener of this.#cursorListeners) listener(next, frame.cursor);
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
    const previous = this.#awareness.getLocalState();
    if (
      previous?.nickname !== this.#identity.nickname ||
      previous.color !== this.#identity.color ||
      previous.selection !== this.#selection
    ) {
      this.#base = undefined;
    } else if (
      this.#base &&
      previous.cursor?.x === this.#position?.x &&
      previous.cursor?.y === this.#position?.y
    ) {
      return;
    }
    this.#awareness.setLocalState({
      nickname: this.#identity.nickname,
      color: this.#identity.color,
      cursor: this.#position ?? null,
      selection: this.#selection,
    });
  }

  #sendLocal = (_change: unknown, origin: unknown): void => {
    if (!this.#connected || origin !== "local") return;
    const clientId = this.#doc.clientID;
    const clock = this.#awareness.meta.get(clientId)!.clock;
    const cursor = this.#awareness.getLocalState()?.cursor as Point | null;
    const now = performance.now();
    if (
      this.#base &&
      cursor &&
      now - this.#base.sentAt < FULL_REFRESH_MS &&
      this.sendCursor?.({
        type: FrameType.CURSOR,
        clientId,
        clock,
        baseClock: this.#base.clock,
        cursor,
      })
    )
      return;
    // A failed socket write can synchronously disconnect this instance.
    if (!this.#connected) return;
    this.#base = { clock, sentAt: now };
    this.send(encodeAwarenessUpdate(this.#awareness, [clientId]));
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
