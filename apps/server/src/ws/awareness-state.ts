import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";

const utf8 = new TextDecoder("utf-8", { fatal: true });

export interface AwarenessUpdate {
  readonly clientId: number;
  readonly clock: number;
  readonly isRemoval: boolean;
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
    return { clientId, clock, isRemoval: state === null };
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
