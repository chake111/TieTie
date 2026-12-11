import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { getHeapStatistics } from "node:v8";

const requireFromServer = createRequire("/app/apps/server/package.json");
const yjsUrl = pathToFileURL(
  requireFromServer.resolve("yjs").replace(/\.cjs$/, ".mjs"),
);
const { Doc } = await import(yjsUrl.href);
const { RoomManager } =
  await import("/app/apps/server/dist/rooms/room-manager.js");

const memoryLimit = Number(readFileSync("/sys/fs/cgroup/memory.max", "utf8"));
const heapLimit = getHeapStatistics().heap_size_limit;
let capturing = false;

function sample(phase) {
  const { rss, heapUsed } = process.memoryUsage();
  console.log(
    JSON.stringify({
      event: "test_memory_sample",
      phase,
      rss,
      heapUsed,
      peakRss: process.resourceUsage().maxRSS * 1024,
      memoryLimit,
      heapLimit,
    }),
  );
}

const loaded = new WeakSet();
const connect = RoomManager.prototype.connect;
RoomManager.prototype.connect = function (...args) {
  const result = connect.apply(this, args);
  if (result.ok && !loaded.has(result.room.doc)) {
    loaded.add(result.room.doc);
    sample("cold");
  }
  return result;
};

const destroy = Doc.prototype.destroy;
Doc.prototype.destroy = function (...args) {
  if (capturing) sample("shadow");
  return destroy.apply(this, args);
};

const applyUpdate = RoomManager.prototype.applyUpdate;
RoomManager.prototype.applyUpdate = function (...args) {
  capturing = true;
  try {
    return applyUpdate.apply(this, args);
  } finally {
    capturing = false;
    sample("growth");
  }
};

await import("/app/apps/server/dist/index.js");
