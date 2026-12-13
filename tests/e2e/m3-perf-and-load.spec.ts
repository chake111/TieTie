import { execFile } from "node:child_process";
import { once } from "node:events";
import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
  chromium,
  test,
  type APIRequestContext,
  type Page,
} from "@playwright/test";
import { decodeFrame, FrameType } from "../../packages/shared/src/protocol";
import { arrows, expect, notes, stage, withGuest } from "./helpers/board";
import { withCompose } from "./helpers/compose";
import { crdt, rawRoom, submitRoomDoc } from "./helpers/raw-room";

const execute = promisify(execFile);
// eslint-disable-next-line security/detect-non-literal-fs-filename -- the benchmark fixture is checked in beside this test.
const script = await readFile(
  new URL("./helpers/bench-peer.mjs", import.meta.url),
  "utf8",
);
const serverPackage = fileURLToPath(
  new URL("../../apps/server/package.json", import.meta.url),
);
const read = createRequire(serverPackage)("lib0/decoding") as {
  createDecoder(payload: Uint8Array): unknown;
  readVarUint(decoder: unknown): number;
  readVarString(decoder: unknown): string;
};

function watchCursorSamples(page: Page): ReadonlySet<number> {
  const samples = new Set<number>();
  page.on("websocket", (socket) => {
    let leaderId: number | undefined;
    socket.on("framereceived", ({ payload }) => {
      if (typeof payload === "string") return;
      if (payload[0] !== FrameType.AWARENESS && payload[0] !== FrameType.CURSOR)
        return;
      const frame = decodeFrame(payload);
      if (frame.type === FrameType.CURSOR && frame.clientId === leaderId)
        samples.add(frame.clock - 1);
      if (frame.type !== FrameType.AWARENESS) return;
      const decoder = read.createDecoder(frame.payload);
      if (read.readVarUint(decoder) !== 1) return;
      const clientId = read.readVarUint(decoder);
      const clock = read.readVarUint(decoder);
      const state: { nickname?: string } | null = JSON.parse(
        read.readVarString(decoder),
      );
      if (state?.nickname === "采样光标") {
        leaderId = clientId;
        samples.add(clock - 1);
      }
    });
  });
  return samples;
}

const peerResult = (stdout: string) =>
  JSON.parse(stdout.trim().split("\n").at(-1)!) as {
    clients: number;
    addresses: string[];
    samples: number[];
  };
const objectId = (slot: number) =>
  "00000000-0000-4000-8000-" + String(slot).padStart(12, "0");

async function createFixture(request: APIRequestContext, origin: string) {
  const response = await request.post(origin + "/api/rooms");
  expect(response.status()).toBe(201);
  const { roomId } = (await response.json()) as { roomId: string };
  return "/r/" + roomId;
}

function standardBoard() {
  const doc = new crdt.Doc();
  const zones = doc.getMap("zones");
  const elements = doc.getMap("elements");
  const arrows = doc.getMap("arrows");
  const strokes = doc.getMap("strokes");
  const comments = doc.getMap("comments");
  const lines =
    "标准便签包含一段协作文字。\n第二行用于自动高度校验。\n第三行用于持续渲染统计。";
  for (let index = 0; index < 10; index++) {
    zones.set(
      objectId(600 + index),
      new crdt.Map([
        ["x", (index % 5) * 820],
        ["y", Math.floor(index / 5) * 1240],
        ["w", 810],
        ["h", 1200],
        ["title", new crdt.Text("分区 " + index)],
      ]),
    );
  }
  for (let index = 0; index < 320; index++) {
    const sticky = index < 220;
    elements.set(
      objectId(index),
      new crdt.Map([
        ["x", 110 + (index % 20) * 195],
        ["y", 100 + Math.floor(index / 20) * 160],
        ["type", sticky ? "sticky" : index % 2 === 0 ? "rect" : "circle"],
        [
          "text",
          new crdt.Text(
            sticky ? "便签 " + index + "\n" + lines + lines : "图形 " + index,
          ),
        ],
      ]),
    );
  }
  for (let index = 0; index < 100; index++) {
    arrows.set(
      objectId(1_000 + index),
      new crdt.Map([
        ["fromId", objectId(index)],
        ["toId", objectId(index + 20)],
      ]),
    );
  }
  for (let index = 0; index < 40; index++) {
    const points: number[] = [];
    for (let point = 0; point < 150 + index * 3; point++)
      points.push(point * 2, 32 * Math.sin(point / 21));
    strokes.set(
      objectId(1_500 + index),
      new crdt.Map([
        ["x", (index % 10) * 310],
        ["y", 420 + Math.floor(index / 10) * 330],
        ["points", points],
      ]),
    );
  }
  for (let index = 0; index < 30; index++) {
    comments.set(
      objectId(2_000 + index),
      new crdt.Map([
        ["x", 210 + (index % 10) * 330],
        ["y", 290 + Math.floor(index / 10) * 420],
        ["text", new crdt.Text("@测试 固定批注 " + index)],
      ]),
    );
  }
  return doc;
}

function percentile(values: readonly number[], fraction: number) {
  if (!values.length) throw new Error("Expected sample data");
  const sorted = [...values].sort((a, b) => a - b);
  return Number(sorted[Math.ceil(sorted.length * fraction) - 1]!.toFixed(2));
}

async function measureBoard(page: Page, durationMs: number) {
  return page.evaluate(
    (duration) =>
      new Promise<{
        frames: number[];
        objectMs: number[];
        cursorTimes: [number, number][];
      }>((resolve) => {
        const frames: number[] = [];
        const objectMs: number[] = [];
        const cursorTimes: [number, number][] = [];
        const begin = performance.now();
        let previous = begin;
        let lastObject = 0;
        let lastCursor = 0;
        let marker: Element | undefined;
        let cursor: HTMLElement | undefined;
        function collect(now: number) {
          if (now > previous) frames.push(now - previous);
          previous = now;
          if (!marker?.isConnected) {
            marker = [...document.querySelectorAll(".note-text")].find((note) =>
              note.textContent?.startsWith("采样|"),
            );
          }
          const [, index, sentAt] = (marker?.textContent ?? "").split("|");
          const nextObject = Number(index);
          if (nextObject > lastObject) {
            lastObject = nextObject;
            objectMs.push(performance.timeOrigin + now - Number(sentAt));
          }
          if (!cursor?.isConnected) {
            cursor = [
              ...document.querySelectorAll<HTMLElement>(".remote-cursor"),
            ].find((entry) => entry.textContent === "采样光标");
          }
          const x = Number(
            cursor?.style.transform.match(/translate\(([-.\d]+)px/)?.[1],
          );
          const sequence = Math.floor((x - 100 + 1) / 4);
          if (sequence > lastCursor) {
            cursorTimes.push([sequence, performance.timeOrigin + now]);
            lastCursor = sequence;
          }
          if (now - begin >= duration)
            resolve({ frames, objectMs, cursorTimes });
          else requestAnimationFrame(collect);
        }
        requestAnimationFrame(collect);
      }),
    durationMs,
  );
}

async function interact(page: Page, until: number) {
  await page.getByRole("button", { name: "自适应全览" }).click();
  // At minimum zoom the floating header can cover the first row. Leave
  // enough space above it to start the same marquee on a blank canvas.
  const header = await page.locator(".room-heading").boundingBox();
  const first = await notes(page).first().boundingBox();
  if (header && first) {
    const dy = Math.ceil(header.y + header.height + 40 - first.y);
    if (dy > 0) {
      await page.mouse.move(700, 500);
      await page.mouse.down({ button: "middle" });
      await page.mouse.move(700, 500 + dy, { steps: 8 });
      await page.mouse.up({ button: "middle" });
    }
  }
  const left = await notes(page).first().boundingBox();
  const right = await notes(page).nth(19).boundingBox();
  if (!left || !right) throw new Error("Expected the first note row");
  const drag = async (x: number, y: number, toX: number, toY: number) => {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(toX, toY, { steps: 16 });
    await page.mouse.up();
  };
  const marquee = await stage(page).evaluate((canvas, position) => {
    for (let dy = 10; dy < 35; dy += 2) {
      for (let dx = 18; dx < 36; dx += 2) {
        const x = Math.round(position.x - dx);
        const y = Math.round(position.y - dy);
        if (document.elementFromPoint(x, y) === canvas) return { x, y };
      }
    }
  }, left);
  if (!marquee) throw new Error("Expected blank space before the first row");
  await page.mouse.move(marquee.x, marquee.y);
  await page.mouse.down();
  await page.mouse.move(right.x + right.width - 5, left.y + 18, { steps: 16 });
  await expect(page.locator(".selection-marquee")).toBeVisible();
  await page.mouse.up();
  await expect(page.locator(".sticky-note.is-selected")).toHaveCount(20);
  await drag(left.x + 10, left.y + 10, left.x + 17, left.y + 17);
  await page.keyboard.press("Escape");
  const moved = await notes(page).first().boundingBox();
  if (!moved) throw new Error("Expected the moved note");
  await drag(moved.x + 10, moved.y + 10, moved.x + 17, moved.y + 10);
  while (Date.now() < until) {
    await page.keyboard.down("Space");
    await page.mouse.move(700, 525);
    await page.mouse.down();
    await page.mouse.move(730, 540, { steps: 12 });
    await page.mouse.move(700, 525, { steps: 12 });
    await page.mouse.up();
    await page.keyboard.up("Space");
    await page.mouse.wheel(0, 72);
    await page.mouse.wheel(0, -72);
  }
}

test("measures a persisted 500-object board with 20 real connections from four sources", async ({
  request,
}) => {
  test.setTimeout(200_000);
  await withCompose(
    async (stack) => {
      const room = await createFixture(request, stack.origin);
      const seed = standardBoard();
      try {
        await submitRoomDoc(stack.origin, room, seed);
      } finally {
        seed.destroy();
      }
      const chrome = await chromium.launch({
        channel: "chrome",
        headless: process.env.TIETIE_E2E_HEADLESS === "1",
      });
      try {
        const firstScreen = async (page: Page) => {
          const began = performance.now();
          await page.goto(room, { waitUntil: "commit" });
          await expect(notes(page)).toHaveCount(220);
          await expect(
            page.getByRole("button", { name: "便签", exact: true }),
          ).toBeEnabled();
          return performance.now() - began;
        };
        const cold: number[] = [];
        for (let sample = 0; sample < 10; sample++) {
          await expect
            .poll(async () => {
              const reply = await request.get(stack.origin + "/readyz");
              return (await reply.json()).activeRooms;
            })
            .toBe(0);
          await withGuest(chrome, stack.origin, async (page) => {
            cold.push(await firstScreen(page));
          });
        }
        const warm = await chrome.newContext({ baseURL: stack.origin });
        await firstScreen(await warm.newPage());
        const startAt = Date.now() + 14_000;
        const cohorts = [1, 7, 13].map((slot) =>
          stack.runPeer(script, [
            room,
            "load",
            "6",
            String(slot),
            String(startAt),
          ]),
        );
        const local = execute(
          process.execPath,
          [
            "--input-type=module",
            "-e",
            script,
            serverPackage,
            stack.origin.replace("http:", "ws:"),
            stack.origin,
            room,
            "load",
            "1",
            "0",
            String(startAt),
          ],
          { timeout: 60_000 },
        ).then(({ stdout }) => stdout);
        const clients = Promise.all([local, ...cohorts]).catch(
          (error: unknown) => {
            const stderr =
              error instanceof Error && "stderr" in error
                ? String(error.stderr)
                : "";
            const diagnostic = stderr.match(
              /^Error: Benchmark peer[^\r\n]*/m,
            )?.[0];
            throw new Error(diagnostic ?? "Benchmark cohort failed");
          },
        );
        void clients.catch(() => {});
        const path = room.replace("/r/", "/api/rooms/");
        const liveSeats = async () => {
          const reply = await request.get(stack.origin + path);
          expect(reply.status()).toBe(200);
          return (await reply.json()).activeConnections;
        };
        await Promise.race([
          expect.poll(liveSeats, { timeout: 12_000 }).toBe(20),
          clients.then(() => {
            throw new Error("Load completed before all seats were ready");
          }),
        ]);
        await warm.close();
        await expect.poll(liveSeats).toBe(19);
        await delay(Math.max(0, startAt + 250 - Date.now()));

        const loaded: number[] = [];
        for (let sample = 0; sample < 10; sample++) {
          await withGuest(chrome, stack.origin, async (page) => {
            loaded.push(await firstScreen(page));
            await expect(
              page.locator(".note-text").filter({ hasText: /^采样\|/ }),
            ).toHaveCount(1);
            await expect.poll(liveSeats).toBe(20);
          });
          await expect.poll(liveSeats).toBe(19);
        }
        await withGuest(chrome, stack.origin, async (page) => {
          const receivedCursors = watchCursorSamples(page);
          await firstScreen(page);
          await expect(
            page.getByRole("article", { name: /^(矩形|圆形)$/ }),
          ).toHaveCount(100);
          await expect(
            page.getByRole("region", { name: "背景分区" }),
          ).toHaveCount(10);
          await expect(arrows(page)).toHaveCount(100);
          await expect(page.locator("[data-stroke]")).toHaveCount(40);
          await expect(page.getByRole("article", { name: "批注" })).toHaveCount(
            30,
          );
          await expect.poll(liveSeats).toBe(20);
          const measured = measureBoard(page, 12_750);
          void measured.catch(() => {});
          await interact(page, Date.now() + 12_000);
          const metrics = await measured;
          await expect.poll(liveSeats).toBe(20);
          const results = await clients;
          const [leader, ...peers] = results.map(peerResult);
          const sourceAddresses = new Set(
            peers.flatMap((peer) => peer.addresses),
          );
          expect(sourceAddresses.size).toBe(3);
          expect(peers.map((peer) => peer.clients)).toEqual([6, 6, 6]);
          const cursorMs = metrics.cursorTimes.flatMap(
            ([sequence, renderedAt]) => {
              if (!receivedCursors.has(sequence)) return [];
              const sentAt = leader!.samples.at(sequence - 1);
              return sentAt === undefined ? [] : [renderedAt - sentAt];
            },
          );
          const resultsSummary = {
            connections: 20,
            frameSamples: metrics.frames.length,
            frameP50Ms: percentile(metrics.frames, 0.5),
            frameP95Ms: percentile(metrics.frames, 0.95),
            objectSamples: metrics.objectMs.length,
            objectP95Ms: percentile(metrics.objectMs, 0.95),
            cursorSamples: cursorMs.length,
            cursorP95Ms: percentile(cursorMs, 0.95),
            coldSamples: cold.length,
            coldP95Ms: percentile(cold, 0.95),
            loadedSamples: loaded.length,
            loadedP95Ms: percentile(loaded, 0.95),
          };
          console.log("500-object benchmark " + JSON.stringify(resultsSummary));
          expect(resultsSummary.frameSamples).toBeGreaterThanOrEqual(300);
          expect(resultsSummary.frameP50Ms).toBeLessThanOrEqual(16.7);
          expect(resultsSummary.frameP95Ms).toBeLessThanOrEqual(33.3);
          expect(resultsSummary.objectSamples).toBeGreaterThanOrEqual(100);
          expect(resultsSummary.objectP95Ms).toBeLessThanOrEqual(200);
          expect(resultsSummary.cursorSamples).toBeGreaterThanOrEqual(100);
          expect(resultsSummary.cursorP95Ms).toBeLessThanOrEqual(250);
          expect(resultsSummary.coldSamples).toBeGreaterThanOrEqual(10);
          expect(resultsSummary.coldP95Ms).toBeLessThanOrEqual(2000);
          expect(resultsSummary.loadedSamples).toBeGreaterThanOrEqual(10);
          expect(resultsSummary.loadedP95Ms).toBeLessThanOrEqual(2000);
          await expect(stage(page)).toBeVisible();
        });
      } finally {
        await chrome.close();
      }
    },
    {
      roomMemoryIdleMs: 100,
      getRoomRatePerMinute: 600,
      browserSuite: true,
      appCpus: 2,
    },
  );
});

test("samples cold load, live growth and validation shadows in the 2 GiB app container", async ({
  request,
}) => {
  test.setTimeout(180_000);
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- the profiler is a checked-in fixture for this isolated container.
  const profile = await readFile(
    new URL("./helpers/memory-profile.mjs", import.meta.url),
    "utf8",
  );
  await withCompose(
    async (stack) => {
      const fragmented = new crdt.Doc();
      const text = fragmented.getText("fragmented-benchmark");
      const initialId = fragmented.clientID;
      fragmented.transact(() => {
        for (let index = 0; index < 350_000; index++) {
          fragmented.clientID = 11 + (index % 2);
          text.insert(index, "中");
        }
      });
      fragmented.clientID = initialId;
      const encodedBytes = crdt.encodeStateAsUpdate(fragmented).length;
      expect(encodedBytes).toBeGreaterThan(3_000_000);
      expect(encodedBytes).toBeLessThan(3_300_000);
      const rooms: string[] = [];
      try {
        for (let index = 0; index < 5; index++) {
          const room = await createFixture(request, stack.origin);
          rooms.push(room);
          await submitRoomDoc(stack.origin, room, fragmented);
        }
      } finally {
        fragmented.destroy();
      }
      await stack.restart();
      await expect
        .poll(async () =>
          (await request.get(stack.origin + "/readyz")).status(),
        )
        .toBe(200);

      const residents = [];
      try {
        for (const room of rooms.slice(0, 4)) {
          const socket = rawRoom(stack.origin, room);
          residents.push(socket);
          const [message] = await once(socket, "message");
          expect((message as Uint8Array)[0]).toBe(4);
        }
        const overBudget = rawRoom(stack.origin, rooms[4]!);
        const [code, reason] = await once(overBudget, "close");
        expect([code, String(reason)]).toEqual([4503, "SERVER_BUSY"]);

        const update = new crdt.Doc();
        try {
          update.getText("live-growth").insert(0, "读".repeat(45_000));
          await submitRoomDoc(stack.origin, rooms[0]!, update);
        } finally {
          update.destroy();
        }
        const logs = await stack.readLogs();
        const samples = logs.app
          .split("\n")
          .filter((line) => line.includes('"event":"test_memory_sample"'))
          .map(
            (line) =>
              JSON.parse(line) as {
                phase: string;
                rss: number;
                heapUsed: number;
                peakRss: number;
                memoryLimit: number;
                heapLimit: number;
              },
          );
        const capacity = 2_147_483_648;
        expect(samples.every((sample) => sample.memoryLimit === capacity)).toBe(
          true,
        );
        expect(
          samples.every(
            (sample) => sample.rss < capacity && sample.peakRss < capacity,
          ),
        ).toBe(true);
        for (const phase of ["cold", "growth", "shadow"]) {
          const matches = samples.filter((sample) => sample.phase === phase);
          expect(matches.length).toBeGreaterThan(0);
          console.log(
            "memory " +
              JSON.stringify({
                phase,
                encodedBytes,
                memoryLimit: capacity,
                rss: Math.max(...matches.map((sample) => sample.rss)),
                peakRss: Math.max(...matches.map((sample) => sample.peakRss)),
                heapUsed: Math.max(...matches.map((sample) => sample.heapUsed)),
                heapLimit: matches[0]?.heapLimit,
              }),
          );
        }
      } finally {
        for (const resident of residents) resident.terminate();
      }
    },
    { profileScript: profile, browserSuite: true },
  );
});

test("Caddy preserves independent peer sources and the 41st distinct-source seat receives 4409", async ({
  request,
}) => {
  test.setTimeout(100_000);
  await withCompose(async (stack) => {
    const room = await createFixture(request, stack.origin);
    const holdUntil = Date.now() + 13_000;
    const cohorts = Promise.all(
      Array.from({ length: 5 }, (_, slot) =>
        stack.runPeer(script, [
          room,
          "hold",
          "8",
          String(slot * 8),
          String(holdUntil),
        ]),
      ),
    );
    void cohorts.catch(() => {});
    const path = room.replace("/r/", "/api/rooms/");
    await expect
      .poll(
        async () => {
          const reply = await request.get(stack.origin + path);
          return (await reply.json()).activeConnections;
        },
        { timeout: 12_000 },
      )
      .toBe(40);
    const final = rawRoom(stack.origin, room);
    const [code, reason] = await once(final, "close");
    expect([code, String(reason)]).toEqual([4409, "ROOM_FULL"]);
    const sources = new Set(
      (await cohorts).map(peerResult).flatMap((cohort) => cohort.addresses),
    );
    expect(sources.size).toBe(5);
  });
});
