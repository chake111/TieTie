import { once } from "node:events";
import { createRequire } from "node:module";
import { networkInterfaces } from "node:os";
import { performance } from "node:perf_hooks";
import { clearTimeout, setTimeout } from "node:timers";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";

const [
  serverPackage,
  endpoint,
  origin,
  room,
  mode,
  countValue,
  slotValue,
  startValue,
] = process.argv.slice(1);
if (
  !["127.0.0.1", "caddy"].includes(new URL(endpoint).hostname) ||
  new URL(origin).hostname !== "127.0.0.1" ||
  !/^\/r\/[A-Za-z0-9_-]{22}$/.test(room)
) {
  throw new Error("Expected an isolated TieTie benchmark room");
}

const require = createRequire(serverPackage);
const WebSocket = require("ws");
const Y = require("yjs");
const encoding = require("lib0/encoding");
const decoding = require("lib0/decoding");
const sync = require("y-protocols/sync");
const {
  ChunkReassembler,
  CURSOR_QUERY,
  decodeFrame,
  encodeFrame,
  encodeSyncFrames,
  FrameType,
} = await import(pathToFileURL(require.resolve("@tietie/shared")).href);

const timers = {
  setTimeout(callback, ms) {
    const timer = setTimeout(callback, ms);
    return () => clearTimeout(timer);
  },
};
const localEdit = Symbol("benchmark edit");
const noteId = (slot) =>
  "00000000-0000-4000-8000-" + String(slot).padStart(12, "0");

function connect(slot, syncDoc) {
  const socket = new WebSocket(
    endpoint + room.replace("/r/", "/ws/") + "?" + CURSOR_QUERY,
    {
      origin,
    },
  );
  const doc = new Y.Doc();
  let sequence = 0;
  let transfer = 0;
  let closedCode;
  let baseClock = 0;
  const reassemble = new ChunkReassembler(timers, () => socket.terminate());
  const send = (payload, write) => {
    if (socket.readyState !== WebSocket.OPEN) return;
    const seq = write ? ++sequence : 0;
    for (const frame of encodeSyncFrames(payload, seq, ++transfer))
      socket.send(frame);
  };
  const ready = new Promise((resolve, reject) => {
    socket.once("error", () =>
      reject(new Error("Benchmark peer connection failed")),
    );
    socket.once("close", (code) => {
      closedCode = code;
      reassemble.clear();
      reject(new Error(`Benchmark peer closed before sync with code ${code}`));
    });
    socket.on("message", (bytes) => {
      const frame = decodeFrame(bytes);
      if (
        frame.type === FrameType.CTRL &&
        frame.message.type === "SESSION_READY"
      ) {
        if (!frame.message.cursorFrames)
          return reject(new Error("Benchmark peer missing cursor negotiation"));
        if (!syncDoc) resolve();
        else
          send(
            encoding.encode((encoder) => sync.writeSyncStep1(encoder, doc)),
            false,
          );
        return;
      }
      if (!syncDoc) return;
      const plain =
        frame.type === FrameType.SYNC_CHUNK ? reassemble.add(frame) : frame;
      if (plain?.type !== FrameType.SYNC) return;
      const response = encoding.createEncoder();
      const type = sync.readSyncMessage(
        decoding.createDecoder(plain.payload),
        response,
        doc,
        null,
      );
      if (type === sync.messageYjsSyncStep1)
        send(encoding.toUint8Array(response), true);
      if (type === sync.messageYjsSyncStep2) resolve();
    });
  });
  doc.on("update", (bytes, source) => {
    if (source === localEdit)
      send(
        encoding.encode((encoder) => sync.writeUpdate(encoder, bytes)),
        true,
      );
  });
  return {
    ready,
    check() {
      if (closedCode !== undefined)
        throw new Error(`Benchmark peer closed with code ${closedCode}`);
    },
    move(sample) {
      const clock = sample + 1;
      const cursor = {
        x:
          slot === 0
            ? 100 + 4 * sample
            : 110 + ((8 * sample + 37 * slot) % 650),
        y: 150 + slot * 19,
      };
      if (baseClock && (clock - baseClock) * 83 < 15_000) {
        socket.send(
          encodeFrame({
            type: FrameType.CURSOR,
            clientId: doc.clientID,
            baseClock,
            clock,
            cursor,
          }),
        );
        return;
      }
      baseClock = clock;
      const payload = encoding.encode((encoder) => {
        encoding.writeVarUint(encoder, 1);
        encoding.writeVarUint(encoder, doc.clientID);
        encoding.writeVarUint(encoder, clock);
        encoding.writeVarString(
          encoder,
          JSON.stringify({
            nickname: slot === 0 ? "采样光标" : `压测成员${slot}`,
            color: "orange",
            cursor,
            selection: "",
          }),
        );
      });
      if (socket.readyState === WebSocket.OPEN)
        socket.send(encodeFrame({ type: FrameType.AWARENESS, payload }));
    },
    edit(sample, sentAt) {
      const text = doc.getMap("elements").get(noteId(slot))?.get("text");
      if (!(text instanceof Y.Text))
        throw new Error("Benchmark note was missing");
      doc.transact(() => {
        text.delete(0, text.length);
        text.insert(
          0,
          slot === 0
            ? `采样|${sample}|${sentAt}`
            : `并发修改 ${slot} / ${sample}`,
        );
      }, localEdit);
    },
    async close() {
      try {
        if (socket.readyState !== WebSocket.CLOSED) {
          const done = once(socket, "close");
          socket.close();
          await done;
        }
      } finally {
        doc.destroy();
      }
    },
  };
}

const count = Number(countValue);
const firstSlot = Number(slotValue);
const startAt = Number(startValue);
if (
  !Number.isInteger(count) ||
  count < 1 ||
  count > 8 ||
  !["load", "hold"].includes(mode)
)
  throw new Error("Invalid benchmark cohort");
const clients = Array.from({ length: count }, (_, index) =>
  connect(firstSlot + index, mode === "load"),
);
const samples = [];
try {
  await Promise.all(clients.map(({ ready }) => ready));
  if (mode === "hold") {
    await delay(Math.max(1, startAt + 8_000 - Date.now()));
  } else {
    for (let sample = 1; sample <= 420; sample++) {
      await delay(Math.max(0, startAt + sample * 83 - Date.now()));
      const sentAt = performance.timeOrigin + performance.now();
      clients.forEach((client, index) => {
        client.check();
        client.move(sample);
        const slot = firstSlot + index;
        if (slot === 0 || (sample + slot) % 6 === 0)
          client.edit(sample, sentAt);
      });
      if (firstSlot === 0) samples.push(sentAt);
    }
    await delay(250);
  }
  clients.forEach((client) => client.check());
  const addresses = Object.values(networkInterfaces())
    .flat()
    .filter((entry) => entry?.family === "IPv4" && !entry.internal)
    .map((entry) => entry.address);
  console.log(JSON.stringify({ clients: count, addresses, samples }));
} finally {
  await Promise.allSettled(clients.map((client) => client.close()));
}
