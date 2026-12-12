import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import {
  encodeFrame,
  FrameType,
  MAX_ENCODED_SELECTION,
  TEXT_LIMITS,
  type CursorFrame,
} from "@tietie/shared";

const utf8 = new TextDecoder("utf-8", { fatal: true });

interface AwarenessUpdate {
  readonly clientId: number;
  readonly clock: number;
  readonly isRemoval: boolean;
  readonly base?: {
    clock: number;
    nickname: string;
    color: string;
    selection: string;
  };
}

export interface Presence extends AwarenessUpdate {
  frame: Uint8Array | undefined;
  cursor?: CursorFrame;
}

// Materialize a moved peer only if a legacy client or late joiner needs it.
export function fullPresenceFrame(presence: Presence): Uint8Array {
  if (presence.frame) return presence.frame;
  const { base, cursor } = presence;
  if (!base || !cursor) throw new Error("Missing presence state");
  const payload = encoding.encode((encoder) => {
    encoding.writeVarUint(encoder, 1);
    encoding.writeVarUint(encoder, cursor.clientId);
    encoding.writeVarUint(encoder, cursor.clock);
    encoding.writeVarString(
      encoder,
      JSON.stringify({
        nickname: base.nickname,
        color: base.color,
        cursor: cursor.cursor,
        selection: base.selection,
      }),
    );
  });
  presence.frame = encodeFrame({ type: FrameType.AWARENESS, payload });
  return presence.frame;
}

export function readAwarenessUpdate(
  payload: Uint8Array,
): AwarenessUpdate | undefined {
  try {
    const decoder = decoding.createDecoder(payload);
    if (decoding.readVarUint(decoder) !== 1) return undefined;
    const clientId = decoding.readVarUint(decoder);
    const clock = decoding.readVarUint(decoder);
    const length = decoding.readVarUint(decoder);
    if (decoder.pos + length !== payload.byteLength) return undefined;
    const state: unknown = JSON.parse(
      utf8.decode(payload.subarray(decoder.pos)),
    );
    if (
      !Number.isSafeInteger(clientId) ||
      clientId < 0 ||
      clientId > 0xffff_ffff ||
      !Number.isSafeInteger(clock) ||
      clock < 0 ||
      (state !== null && (typeof state !== "object" || Array.isArray(state)))
    )
      return undefined;
    const update = { clientId, clock, isRemoval: state === null };
    // Only bounded scalar fields may be re-encoded into a legacy 16 KiB frame.
    if (
      state &&
      "nickname" in state &&
      "color" in state &&
      "selection" in state
    ) {
      const { nickname, color, selection } = state;
      if (
        typeof nickname === "string" &&
        nickname.length <= 2 * TEXT_LIMITS.nickname &&
        typeof color === "string" &&
        color.length <= 32 &&
        typeof selection === "string" &&
        selection.length <= MAX_ENCODED_SELECTION &&
        /^[A-Za-z0-9_-]*$/.test(selection)
      )
        return { ...update, base: { clock, nickname, color, selection } };
    }
    return update;
  } catch {
    return undefined;
  }
}

export function encodeAwarenessRemoval(
  clientId: number,
  clock: number,
): Uint8Array {
  return encoding.encode((encoder) => {
    encoding.writeVarUint(encoder, 1);
    encoding.writeVarUint(encoder, clientId);
    encoding.writeVarUint(encoder, clock);
    encoding.writeVarString(encoder, "null");
  });
}
