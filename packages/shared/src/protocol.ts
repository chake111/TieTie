import { fromBase64UrlEncoded, toBase64UrlEncoded } from "lib0/buffer";
import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import { WORLD_MAX, WORLD_MIN } from "./tokens.js";

export const FrameType = {
  SYNC: 0x01,
  AWARENESS: 0x02,
  SYNC_CHUNK: 0x03,
  CTRL: 0x04,
  SYNC_ACK: 0x05,
  CURSOR: 0x06,
} as const;

export const CURSOR_QUERY = "cursor=1";

// Browsers include extension parameters, while ws exposes names only.
export function hasSnapshotCompression(extensions: string): boolean {
  return extensions
    .split(",")
    .some((value) => value.split(";", 1)[0]?.trim() === "permessage-deflate");
}

export const MAX_WS_FRAME_BYTES = 65_536;
export const MAX_AWARENESS_FRAME_BYTES = 16_384;
export const MAX_CONTROL_FRAME_BYTES = 4_096;
export const SYNC_CHUNK_BYTES = 60_000;
export const MAX_SYNC_PAYLOAD_BYTES = 4_259_840;
export const MAX_SYNC_CHUNKS = 72;
export const MAX_SYNC_CHUNK_FRAME_BYTES = 60_128;
export const SYNC_CHUNK_TIMEOUT_MS = 10_000;
export const MAX_SELECTION_ITEMS = 500;

export const WsCloseCode = {
  NORMAL_CLOSURE: 1000,
  SERVER_SHUTDOWN: 1001,
  ABNORMAL_CLOSURE: 1006,
  RATE_LIMITED: 1008,
  PROTOCOL_ERROR: 1008,
  PAYLOAD_TOO_LARGE: 1009,
  ROOM_NOT_FOUND: 4404,
  ROOM_FULL: 4409,
  ROOM_STORAGE_FULL: 4413,
  STORAGE_CAPACITY_EXCEEDED: 4413,
  IP_ROOM_CONN_LIMIT: 4429,
  IP_GLOBAL_CONN_LIMIT: 4429,
  SERVER_BUSY: 4503,
} as const;

export const ErrorCode = {
  NORMAL_CLOSURE: "NORMAL_CLOSURE",
  SERVER_SHUTDOWN: "SERVER_SHUTDOWN",
  RATE_LIMITED: "RATE_LIMITED",
  PROTOCOL_ERROR: "PROTOCOL_ERROR",
  PAYLOAD_TOO_LARGE: "PAYLOAD_TOO_LARGE",
  ROOM_NOT_FOUND: "ROOM_NOT_FOUND",
  ROOM_FULL: "ROOM_FULL",
  ROOM_STORAGE_FULL: "ROOM_STORAGE_FULL",
  STORAGE_CAPACITY_EXCEEDED: "STORAGE_CAPACITY_EXCEEDED",
  IP_ROOM_CONN_LIMIT: "IP_ROOM_CONN_LIMIT",
  IP_GLOBAL_CONN_LIMIT: "IP_GLOBAL_CONN_LIMIT",
  SERVER_BUSY: "SERVER_BUSY",
} as const;

export const ROOM_ID_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;

export function isRoomId(value: unknown): value is string {
  return typeof value === "string" && ROOM_ID_PATTERN.test(value);
}

export type ControlMessage =
  | {
      readonly type: "SESSION_READY";
      readonly isStorageFull: boolean;
      readonly storageBytes: number;
      readonly maxRoomStorageBytes: number;
      readonly schemaVersion: number;
      readonly serverBuildId: string;
      readonly cursorFrames?: true;
    }
  | { readonly type: "ROOM_STORAGE_FULL"; readonly storageBytes: number }
  | { readonly type: "ROOM_WRITABLE" }
  | { readonly type: "STORAGE_CAPACITY_EXCEEDED" };

export interface SyncFrame {
  readonly type: typeof FrameType.SYNC;
  readonly clientSeq: number;
  readonly payload: Uint8Array;
}

export interface SyncChunkFrame {
  readonly type: typeof FrameType.SYNC_CHUNK;
  readonly clientSeq: number;
  readonly transferId: number;
  readonly chunkIndex: number;
  readonly totalChunks: number;
  readonly totalBytes: number;
  readonly payload: Uint8Array;
}

export interface CursorFrame {
  readonly type: typeof FrameType.CURSOR;
  readonly clientId: number;
  readonly baseClock: number;
  readonly clock: number;
  readonly cursor: { readonly x: number; readonly y: number };
}

export type ProtocolFrame =
  | SyncFrame
  | SyncChunkFrame
  | CursorFrame
  | { readonly type: typeof FrameType.AWARENESS; readonly payload: Uint8Array }
  | { readonly type: typeof FrameType.CTRL; readonly message: ControlMessage }
  | {
      readonly type: typeof FrameType.SYNC_ACK;
      readonly ackedSeq: number;
      readonly serverTimeMs: number;
    };

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder("utf-8", { fatal: true });

function uint(value: unknown, min = 0): number {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < min
  ) {
    throw new RangeError("Invalid protocol integer");
  }
  return value;
}

function readUint(decoder: decoding.Decoder, min = 0): number {
  try {
    return uint(decoding.readVarUint(decoder), min);
  } catch {
    throw new RangeError("Invalid frame integer");
  }
}

function requireBytes(length: number, limit: number): void {
  if (length < 1 || length > limit)
    throw new RangeError("Invalid frame length");
}

function checkCursor(frame: CursorFrame): CursorFrame {
  if (
    uint(frame.clientId) > 0xffff_ffff ||
    uint(frame.clock) <= uint(frame.baseClock)
  )
    throw new RangeError("Invalid cursor clock or client");
  for (const value of [frame.cursor.x, frame.cursor.y]) {
    if (
      !Number.isSafeInteger(value * 10) ||
      value < WORLD_MIN ||
      value > WORLD_MAX
    )
      throw new RangeError("Invalid cursor coordinate");
  }
  return frame;
}

function validateChunk(chunk: SyncChunkFrame): void {
  uint(chunk.clientSeq);
  uint(chunk.transferId);
  uint(chunk.chunkIndex);
  uint(chunk.totalChunks, 1);
  uint(chunk.totalBytes, 1);
  requireBytes(chunk.payload.byteLength, SYNC_CHUNK_BYTES);
  if (
    chunk.chunkIndex >= chunk.totalChunks ||
    chunk.totalChunks > MAX_SYNC_CHUNKS ||
    chunk.totalBytes > MAX_SYNC_PAYLOAD_BYTES ||
    chunk.totalBytes > chunk.totalChunks * SYNC_CHUNK_BYTES ||
    chunk.totalBytes < chunk.totalChunks ||
    chunk.payload.byteLength > chunk.totalBytes
  ) {
    throw new RangeError("Invalid chunk bounds");
  }
}

function controlMessage(value: unknown): ControlMessage {
  if (!value || typeof value !== "object" || !("type" in value)) {
    throw new RangeError("Invalid control message");
  }
  switch (value.type) {
    case "SESSION_READY": {
      if (
        !("storageBytes" in value) ||
        !("maxRoomStorageBytes" in value) ||
        !("schemaVersion" in value) ||
        !("isStorageFull" in value) ||
        typeof value.isStorageFull !== "boolean" ||
        !("serverBuildId" in value) ||
        typeof value.serverBuildId !== "string" ||
        value.serverBuildId === ""
      ) {
        throw new RangeError("Invalid session metadata");
      }
      return {
        type: value.type,
        isStorageFull: value.isStorageFull,
        storageBytes: uint(value.storageBytes),
        maxRoomStorageBytes: uint(value.maxRoomStorageBytes, 1),
        schemaVersion: uint(value.schemaVersion, 1),
        serverBuildId: value.serverBuildId,
        ...("cursorFrames" in value &&
          value.cursorFrames === true && { cursorFrames: true }),
      };
    }
    case "ROOM_STORAGE_FULL":
      if (!("storageBytes" in value))
        throw new RangeError("Invalid room capacity metadata");
      return { type: value.type, storageBytes: uint(value.storageBytes) };
    case "ROOM_WRITABLE":
    case "STORAGE_CAPACITY_EXCEEDED":
      return { type: value.type };
    default:
      throw new RangeError("Unknown control message");
  }
}

function readControl(payload: Uint8Array): ControlMessage {
  let value: unknown;
  try {
    value = JSON.parse(textDecoder.decode(payload));
  } catch {
    throw new RangeError("Invalid control JSON");
  }
  return controlMessage(value);
}

export function encodeFrame(frame: ProtocolFrame): Uint8Array<ArrayBuffer> {
  const encoder = encoding.createEncoder();
  encoding.writeUint8(encoder, frame.type);
  switch (frame.type) {
    case FrameType.SYNC:
      encoding.writeVarUint(encoder, uint(frame.clientSeq));
      requireBytes(
        frame.payload.byteLength,
        MAX_WS_FRAME_BYTES - encoding.length(encoder),
      );
      encoding.writeUint8Array(encoder, frame.payload);
      break;
    case FrameType.AWARENESS:
      requireBytes(frame.payload.byteLength, MAX_AWARENESS_FRAME_BYTES - 1);
      encoding.writeUint8Array(encoder, frame.payload);
      break;
    case FrameType.CURSOR:
      checkCursor(frame);
      encoding.writeVarUint(encoder, frame.clientId);
      encoding.writeVarUint(encoder, frame.baseClock);
      encoding.writeVarUint(encoder, frame.clock);
      encoding.writeVarInt(encoder, frame.cursor.x * 10);
      encoding.writeVarInt(encoder, frame.cursor.y * 10);
      break;
    case FrameType.SYNC_CHUNK:
      validateChunk(frame);
      encoding.writeVarUint(encoder, frame.clientSeq);
      encoding.writeVarUint(encoder, frame.transferId);
      encoding.writeVarUint(encoder, frame.chunkIndex);
      encoding.writeVarUint(encoder, frame.totalChunks);
      encoding.writeVarUint(encoder, frame.totalBytes);
      encoding.writeUint8Array(encoder, frame.payload);
      break;
    case FrameType.CTRL: {
      const payload = textEncoder.encode(
        JSON.stringify(controlMessage(frame.message)),
      );
      requireBytes(payload.byteLength, MAX_CONTROL_FRAME_BYTES - 1);
      encoding.writeUint8Array(encoder, payload);
      break;
    }
    case FrameType.SYNC_ACK:
      encoding.writeVarUint(encoder, uint(frame.ackedSeq, 1));
      encoding.writeVarUint(encoder, uint(frame.serverTimeMs));
      break;
    default:
      throw new RangeError("Unknown frame type");
  }
  return encoding.toUint8Array(encoder);
}

export function decodeFrame(input: Uint8Array | ArrayBuffer): ProtocolFrame {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  requireBytes(bytes.byteLength, MAX_WS_FRAME_BYTES);
  const decoder = decoding.createDecoder(bytes);
  const type = decoding.readUint8(decoder);
  switch (type) {
    case FrameType.SYNC: {
      const clientSeq = readUint(decoder);
      const payload = decoding.readTailAsUint8Array(decoder);
      requireBytes(payload.byteLength, MAX_WS_FRAME_BYTES);
      return { type, clientSeq, payload };
    }
    case FrameType.AWARENESS:
      requireBytes(bytes.byteLength - 1, MAX_AWARENESS_FRAME_BYTES - 1);
      return { type, payload: decoding.readTailAsUint8Array(decoder) };
    case FrameType.CURSOR: {
      requireBytes(bytes.byteLength, 28);
      const clientId = readUint(decoder);
      const baseClock = readUint(decoder);
      const clock = readUint(decoder);
      let x: number;
      let y: number;
      try {
        x = decoding.readVarInt(decoder) / 10;
        y = decoding.readVarInt(decoder) / 10;
      } catch {
        throw new RangeError("Invalid cursor coordinates");
      }
      if (decoding.hasContent(decoder))
        throw new RangeError("Unexpected cursor bytes");
      return checkCursor({
        type,
        clientId,
        baseClock,
        clock,
        cursor: { x, y },
      });
    }
    case FrameType.SYNC_CHUNK: {
      requireBytes(bytes.byteLength, MAX_SYNC_CHUNK_FRAME_BYTES);
      const chunk = {
        type,
        clientSeq: readUint(decoder),
        transferId: readUint(decoder),
        chunkIndex: readUint(decoder),
        totalChunks: readUint(decoder),
        totalBytes: readUint(decoder),
        payload: decoding.readTailAsUint8Array(decoder),
      };
      validateChunk(chunk);
      return chunk;
    }
    case FrameType.CTRL:
      requireBytes(bytes.byteLength - 1, MAX_CONTROL_FRAME_BYTES - 1);
      return {
        type,
        message: readControl(decoding.readTailAsUint8Array(decoder)),
      };
    case FrameType.SYNC_ACK: {
      const ackedSeq = readUint(decoder, 1);
      const serverTimeMs = readUint(decoder);
      if (decoding.hasContent(decoder))
        throw new RangeError("Unexpected ACK bytes");
      return { type, ackedSeq, serverTimeMs };
    }
    default:
      throw new RangeError("Unknown frame type");
  }
}

export function encodeSyncFrames(
  payload: Uint8Array,
  clientSeq: number,
  transferId: number,
): Uint8Array<ArrayBuffer>[] {
  const totalBytes = payload.byteLength;
  requireBytes(totalBytes, MAX_SYNC_PAYLOAD_BYTES);
  if (totalBytes <= SYNC_CHUNK_BYTES) {
    return [encodeFrame({ type: FrameType.SYNC, clientSeq, payload })];
  }
  const totalChunks = Math.ceil(totalBytes / SYNC_CHUNK_BYTES);
  const frames: Uint8Array<ArrayBuffer>[] = [];
  for (let chunkIndex = 0; chunkIndex < totalChunks; chunkIndex++) {
    const offset = chunkIndex * SYNC_CHUNK_BYTES;
    frames.push(
      encodeFrame({
        type: FrameType.SYNC_CHUNK,
        clientSeq,
        transferId,
        chunkIndex,
        totalChunks,
        totalBytes,
        payload: payload.subarray(offset, offset + SYNC_CHUNK_BYTES),
      }),
    );
  }
  return frames;
}

export function reassembleSyncChunks(
  chunks: readonly SyncChunkFrame[],
): SyncFrame {
  const first = chunks.at(0);
  if (!first || first.totalChunks !== chunks.length)
    throw new RangeError("Incomplete transfer");
  validateChunk(first);
  const { transferId, clientSeq, totalBytes, totalChunks } = first;
  const payload = new Uint8Array(totalBytes);
  let offset = 0;
  for (const [index, chunk] of chunks.entries()) {
    validateChunk(chunk);
    if (
      chunk.chunkIndex !== index ||
      chunk.transferId !== transferId ||
      chunk.clientSeq !== clientSeq ||
      chunk.totalChunks !== totalChunks ||
      chunk.totalBytes !== totalBytes ||
      offset + chunk.payload.byteLength > totalBytes
    ) {
      throw new RangeError("Inconsistent transfer");
    }
    payload.set(chunk.payload, offset);
    offset += chunk.payload.byteLength;
  }
  if (offset !== totalBytes) throw new RangeError("Incomplete transfer");
  return { type: FrameType.SYNC, clientSeq, payload };
}

const UUID_BYTES = 16;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]*$/;
export const MAX_ENCODED_SELECTION = Math.ceil(
  (MAX_SELECTION_ITEMS * UUID_BYTES * 4) / 3,
);

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value);
}

export function encodeUuidSelection(ids: readonly string[]): string {
  if (ids.length > MAX_SELECTION_ITEMS)
    throw new RangeError("Too many selected IDs");
  const bytes = new Uint8Array(ids.length * UUID_BYTES);
  let offset = 0;
  for (const id of ids) {
    if (!isUuid(id)) throw new RangeError("Expected UUID");
    const hex = id.replaceAll("-", "");
    for (let index = 0; index < hex.length; index += 2) {
      bytes[offset++] = Number.parseInt(hex.slice(index, index + 2), 16);
    }
  }
  return toBase64UrlEncoded(bytes);
}

export function decodeUuidSelection(encoded: string): string[] {
  if (
    encoded.length > MAX_ENCODED_SELECTION ||
    !BASE64URL_PATTERN.test(encoded)
  ) {
    throw new RangeError("Invalid selection encoding");
  }
  let bytes: Uint8Array;
  try {
    bytes = fromBase64UrlEncoded(encoded);
  } catch {
    throw new RangeError("Invalid selection encoding");
  }
  if (
    bytes.length % UUID_BYTES !== 0 ||
    toBase64UrlEncoded(bytes) !== encoded
  ) {
    throw new RangeError("Invalid UUID bytes");
  }
  const ids: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += UUID_BYTES) {
    const hex = Array.from(
      bytes.subarray(offset, offset + UUID_BYTES),
      (byte) => byte.toString(16).padStart(2, "0"),
    ).join("");
    ids.push(
      `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`,
    );
  }
  return ids;
}
