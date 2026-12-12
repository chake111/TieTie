import { expect, it } from "vitest";
import { ChunkReassembler } from "./chunk-reassembler.js";
import { Awareness, encodeAwarenessUpdate } from "y-protocols/awareness";
import * as Y from "yjs";
import {
  decodeFrame,
  decodeUuidSelection,
  encodeFrame,
  encodeSyncFrames,
  encodeUuidSelection,
  FrameType,
  isRoomId,
  reassembleSyncChunks,
  type ControlMessage,
  type ProtocolFrame,
} from "./protocol.js";

const ready: ControlMessage = {
  type: "SESSION_READY",
  isStorageFull: false,
  storageBytes: 512,
  maxRoomStorageBytes: 4_194_304,
  schemaVersion: 2,
  serverBuildId: "test",
};

it("encodes and decodes all wire frame types", () => {
  const data = Uint8Array.of(0, 1, 2);
  const frames: ProtocolFrame[] = [
    { type: FrameType.SYNC, clientSeq: 128, payload: data },
    { type: FrameType.AWARENESS, payload: data },
    {
      type: FrameType.SYNC_CHUNK,
      clientSeq: 2,
      transferId: 3,
      chunkIndex: 0,
      totalChunks: 2,
      totalBytes: 60_001,
      payload: data,
    },
    { type: FrameType.CTRL, message: ready },
    {
      type: FrameType.SYNC_ACK,
      ackedSeq: 128,
      serverTimeMs: 1_730_000_000_000,
    },
    {
      type: FrameType.CURSOR,
      clientId: 123,
      baseClock: 5,
      clock: 6,
      cursor: { x: -40.3, y: 8.2 },
    },
  ];
  const encoded = frames.map(encodeFrame);
  expect(encoded.map((bytes) => bytes[0])).toEqual([1, 2, 3, 4, 5, 6]);
  expect(encoded[0]).toEqual(Uint8Array.of(1, 128, 1, 0, 1, 2));
  expect(encoded[1]).toEqual(Uint8Array.of(2, 0, 1, 2));
  expect(encoded.map(decodeFrame)).toEqual(frames);

  const controls: ControlMessage[] = [
    { ...ready, cursorFrames: true },
    { type: "ROOM_STORAGE_FULL", storageBytes: 4_194_305 },
    { type: "ROOM_WRITABLE" },
    { type: "STORAGE_CAPACITY_EXCEEDED" },
  ];
  for (const message of controls) {
    const frame = { type: FrameType.CTRL, message } as const;
    expect(decodeFrame(encodeFrame(frame).buffer)).toEqual(frame);
  }
});

it("bounds cursor coordinates and clocks and rejects truncated or padded frames", () => {
  const frame = {
    type: FrameType.CURSOR,
    clientId: 0xffff_ffff,
    baseClock: Number.MAX_SAFE_INTEGER - 1,
    clock: Number.MAX_SAFE_INTEGER,
    cursor: { x: -50_000, y: 50_000 },
  } as const;
  const bytes = encodeFrame(frame);
  expect(bytes.length).toBeLessThanOrEqual(28);
  expect(decodeFrame(bytes)).toEqual(frame);
  expect(() => decodeFrame(bytes.slice(0, -1))).toThrow(RangeError);
  expect(() => decodeFrame(Uint8Array.of(6, 1, 1, 2, 0, 0, 0))).toThrow(
    RangeError,
  );
  for (const x of [50_000.1, -50_001, 5.05, NaN, Infinity])
    expect(() => encodeFrame({ ...frame, cursor: { x, y: 0 } })).toThrow(
      RangeError,
    );
  expect(() => encodeFrame({ ...frame, clientId: 2 ** 32 })).toThrow(
    RangeError,
  );
  expect(() => encodeFrame({ ...frame, clock: frame.baseClock })).toThrow(
    RangeError,
  );
  expect(() => decodeFrame(Uint8Array.of(6, 1, 2, 2, 0, 0))).toThrow(
    RangeError,
  );
});

it("distinguishes payload thresholds from complete wire frame limits", () => {
  const payload = new Uint8Array(60_000);
  const boundary = encodeSyncFrames(payload, 7, 9);
  expect(boundary).toHaveLength(1);
  expect(boundary.at(0)?.at(0)).toBe(FrameType.SYNC);

  expect(
    encodeFrame({
      type: FrameType.SYNC,
      clientSeq: 0,
      payload: new Uint8Array(65_534),
    }),
  ).toHaveLength(65_536);
  expect(() =>
    encodeFrame({
      type: FrameType.SYNC,
      clientSeq: 0,
      payload: new Uint8Array(65_535),
    }),
  ).toThrow(RangeError);
  expect(() =>
    encodeFrame({ type: FrameType.AWARENESS, payload: new Uint8Array(16_384) }),
  ).toThrow(RangeError);
  expect(() =>
    encodeFrame({
      type: FrameType.CTRL,
      message: { ...ready, serverBuildId: "测".repeat(1_365) },
    }),
  ).toThrow(RangeError);
});

it("slices and reassembles in order with exact transfer metadata", () => {
  const payload = new Uint8Array(120_001);
  payload.set([1, 2, 3], 59_999);
  payload.set([4, 5], 119_999);
  const frames = encodeSyncFrames(payload, 18, 123);
  expect(frames).toHaveLength(3);
  const chunks = frames.map((frame) => {
    expect(frame.byteLength).toBeLessThanOrEqual(60_128);
    const chunk = decodeFrame(frame);
    if (chunk.type !== FrameType.SYNC_CHUNK) throw new Error("Expected chunk");
    return chunk;
  });
  expect(chunks.map(({ payload }) => payload.length)).toEqual([
    60_000, 60_000, 1,
  ]);
  expect(reassembleSyncChunks(chunks)).toEqual({
    type: FrameType.SYNC,
    clientSeq: 18,
    payload,
  });
  expect(() => reassembleSyncChunks([...chunks].reverse())).toThrow(RangeError);
  expect(() => reassembleSyncChunks(chunks.slice(0, 2))).toThrow(RangeError);
  const mismatched = chunks.map((chunk) =>
    chunk.chunkIndex === 1 ? { ...chunk, clientSeq: 19 } : chunk,
  );
  expect(() => reassembleSyncChunks(mismatched)).toThrow(RangeError);
  const wrongLength = chunks.map((chunk) => ({
    ...chunk,
    totalBytes: 120_002,
  }));
  expect(() => reassembleSyncChunks(wrongLength)).toThrow(RangeError);
  expect(encodeSyncFrames(new Uint8Array(4_259_840), 0, 123)).toHaveLength(71);
  expect(() => encodeSyncFrames(new Uint8Array(4_259_841), 0, 123)).toThrow(
    RangeError,
  );
});

it("keeps two otherwise compatible in-memory sync transfers separate", () => {
  const payload = new Uint8Array(120_001);
  const decodeChunks = (transferId: number) =>
    encodeSyncFrames(payload, 18, transferId).map((bytes) => {
      const frame = decodeFrame(bytes);
      if (frame.type !== FrameType.SYNC_CHUNK)
        throw new Error("Expected chunk");
      return frame;
    });
  const [first, second, third] = decodeChunks(123);
  const [, otherSecond] = decodeChunks(124);
  if (!first || !second || !third || !otherSecond)
    throw new Error("Expected three chunks per transfer");

  const stream = new ChunkReassembler({ setTimeout: () => () => {} }, () => {});
  expect(() => reassembleSyncChunks([first, otherSecond, third])).toThrow(
    RangeError,
  );
  expect(stream.add(first)).toBeUndefined();
  expect(() => stream.add(otherSecond)).toThrow(RangeError);
  expect(stream.active).toBe(false);
  expect(stream.add(first)).toBeUndefined();
  expect(stream.add(second)).toBeUndefined();
  expect(stream.add(third)).toEqual({
    type: FrameType.SYNC,
    clientSeq: 18,
    payload,
  });
});

it("rejects incomplete or inconsistent frames", () => {
  expect(() => decodeFrame(Uint8Array.of(5, 128))).toThrow(RangeError);
  expect(() => decodeFrame(Uint8Array.of(5, 1, 2, 3))).toThrow(RangeError);
  expect(() => decodeFrame(Uint8Array.of(5, 0, 2))).toThrow(RangeError);
  expect(() => decodeFrame(Uint8Array.of(4, 255))).toThrow(RangeError);
  expect(() => decodeFrame(Uint8Array.of(6))).toThrow(RangeError);
  expect(() => decodeFrame(new Uint8Array(0))).toThrow(RangeError);
  expect(() =>
    encodeFrame({
      type: FrameType.SYNC_CHUNK,
      clientSeq: 1,
      transferId: 1,
      chunkIndex: 0,
      totalChunks: 73,
      totalBytes: 61_000,
      payload: Uint8Array.of(1),
    }),
  ).toThrow(RangeError);
});

it("packs 500 UUIDs into one canonical base64url string", () => {
  const uuids = Array.from(
    { length: 500 },
    (_, index) =>
      `00000000-0000-4000-8000-${index.toString(16).padStart(12, "0")}`,
  );
  const packed = encodeUuidSelection(uuids);
  expect(packed).toMatch(/^[A-Za-z0-9_-]+$/);
  expect(new TextEncoder().encode(packed)).toHaveLength(10_667);
  expect(decodeUuidSelection(packed)).toEqual(uuids);
  const doc = new Y.Doc();
  const awareness = new Awareness(doc);
  try {
    awareness.setLocalState({
      nickname: "界".repeat(24),
      color: "indigo",
      selected: packed,
    });
    const payload = encodeAwarenessUpdate(awareness, [doc.clientID]);
    const frame = encodeFrame({ type: FrameType.AWARENESS, payload });
    expect(frame.byteLength).toBeLessThanOrEqual(16_384);
    expect(decodeFrame(frame)).toEqual({ type: FrameType.AWARENESS, payload });
  } finally {
    awareness.destroy();
    doc.destroy();
  }
  expect(decodeUuidSelection("")).toEqual([]);
  expect(() => encodeUuidSelection([...uuids, ...uuids.slice(0, 1)])).toThrow(
    RangeError,
  );
  expect(() => encodeUuidSelection(["abc"])).toThrow(RangeError);
  expect(() => decodeUuidSelection(packed + "=")).toThrow(RangeError);
  expect(() => decodeUuidSelection("A")).toThrow(RangeError);
  expect(() => decodeUuidSelection("AB")).toThrow(RangeError);
});

it("validates room IDs without accepting trailing whitespace", () => {
  expect(isRoomId("AZaz09_-AZaz09_-")).toBe(true);
  expect(isRoomId("a".repeat(64))).toBe(true);
  expect(isRoomId("a".repeat(15))).toBe(false);
  expect(isRoomId("a".repeat(65))).toBe(false);
  expect(isRoomId("a".repeat(16) + "\n")).toBe(false);
  expect(isRoomId("a".repeat(16) + "/")).toBe(false);
});
