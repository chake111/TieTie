import { once, type EventEmitter } from "node:events";
import { createRequire } from "node:module";
import {
  decodeFrame,
  encodeSyncFrames,
  FrameType,
} from "../../../packages/shared/src/protocol";
import type { getRoomRoots } from "../../../packages/shared/src/crdt-schema";

const require = createRequire(
  new URL("../../../apps/server/package.json", import.meta.url),
);

type Doc = Parameters<typeof getRoomRoots>[0];
type ObjectMap = NonNullable<
  ReturnType<ReturnType<typeof getRoomRoots>["elements"]["get"]>
>;
export const crdt = require("yjs") as {
  Doc: new () => Doc;
  Map: new (values: [string, unknown][]) => ObjectMap;
  Text: new (text?: string) => ReturnType<Doc["getText"]>;
  encodeStateAsUpdate(doc: Doc): Uint8Array;
};

const encoding = require("lib0/encoding") as {
  encode(write: (encoder: unknown) => void): Uint8Array;
  writeVarUint(encoder: unknown, value: number): void;
  writeVarUint8Array(encoder: unknown, value: Uint8Array): void;
};

interface RawSocket extends EventEmitter {
  send(bytes: Uint8Array): void;
  close(): void;
  terminate(): void;
}

const WebSocket: new (
  url: URL,
  options: { origin: string },
) => RawSocket = require("ws");

export function rawRoom(origin: string, room: string, requestOrigin = origin) {
  const url = new URL(room.replace("/r/", "/ws/"), origin);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  const socket = new WebSocket(url, { origin: requestOrigin });
  socket.on("error", () => {});
  return socket;
}

export async function submitRoomDoc(
  origin: string,
  room: string,
  doc: Doc,
): Promise<void> {
  const socket = rawRoom(origin, room);
  const closed = once(socket, "close");
  const payload = encoding.encode((encoder) => {
    encoding.writeVarUint(encoder, 2);
    encoding.writeVarUint8Array(encoder, crdt.encodeStateAsUpdate(doc));
  });
  let acked = false;
  socket.once("open", () => {
    for (const frame of encodeSyncFrames(payload, 1, 1)) socket.send(frame);
  });
  socket.on("message", (data: Uint8Array) => {
    const frame = decodeFrame(data);
    if (frame.type === FrameType.SYNC_ACK && frame.ackedSeq === 1) {
      acked = true;
      socket.close();
    }
  });
  try {
    await closed;
    if (!acked) throw new Error("Synthetic room did not ACK the fixture");
  } finally {
    socket.terminate();
  }
}
