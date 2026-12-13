import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import type { EventEmitter } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import type { Page } from "@playwright/test";
import {
  decodeUuidSelection,
  encodeFrame,
  encodeUuidSelection,
  FrameType,
  MAX_AWARENESS_FRAME_BYTES,
} from "../../packages/shared/src/protocol";
import {
  addNote,
  createBoard,
  expect,
  notes,
  openBoard,
  stage,
  test,
  watchBrowser,
  watchFrames,
  withGuest,
} from "./helpers/board";

interface SilentPeer extends EventEmitter {
  send(bytes: Uint8Array): void;
  pong(bytes: Buffer): void;
  terminate(): void;
}

const require = createRequire(
  new URL("../../apps/server/package.json", import.meta.url),
);
const RawSocket: new (
  url: URL,
  options: { origin: string; autoPong: boolean },
) => SilentPeer = require("ws").WebSocket;

const lib0 = require("lib0/encoding") as {
  encode(write: (encoder: unknown) => void): Uint8Array;
  writeVarUint(encoder: unknown, value: number): void;
  writeVarString(encoder: unknown, value: string): void;
};
const read = require("lib0/decoding") as {
  createDecoder(payload: Uint8Array): unknown;
  readVarUint(decoder: unknown): number;
  readVarString(decoder: unknown): string;
};

function presence(clientId: number, nickname: string, ids: string[] = []) {
  const payload = lib0.encode((encoder) => {
    lib0.writeVarUint(encoder, 1);
    lib0.writeVarUint(encoder, clientId);
    lib0.writeVarUint(encoder, 1);
    lib0.writeVarString(
      encoder,
      JSON.stringify({
        nickname,
        color: "orange",
        cursor: { x: 150, y: 230 },
        selection: encodeUuidSelection(ids),
      }),
    );
  });
  return encodeFrame({ type: FrameType.AWARENESS, payload });
}

function member(page: Page, name: string) {
  return page
    .getByRole("group", { name: "在线成员" })
    .getByRole("img", { name, exact: true });
}

async function nickname(page: Page, name: string) {
  await page.getByRole("button", { name: "修改访客昵称" }).click();
  await page.getByRole("textbox", { name: "访客昵称" }).fill(name);
  await page.getByRole("button", { name: "保存昵称" }).click();
}

test("shares independent tabs, sanitized nicknames, cursors, and selection", async ({
  page: a,
  browser,
  baseURL,
}) => {
  const room = await createBoard(a);
  await addNote(a, 235, 220, "左侧便签");
  await addNote(a, 625, 220, "右侧便签");
  await nickname(a, "松\u202E果");
  const a2 = await a.context().newPage();
  await openBoard(a2, room);
  await withGuest(browser, baseURL, async (b) => {
    const diagnostics = await watchBrowser(b);
    await openBoard(b, room);
    const members = b.getByRole("group", { name: "在线成员" });
    await expect(members.getByRole("img")).toHaveCount(3);
    await expect(member(b, "松果")).toHaveCount(2);
    await nickname(a, "松\u202E果一");
    await expect(member(b, "松果一")).toHaveCount(1);
    await expect(member(b, "松果")).toHaveCount(1);

    const left = notes(b).filter({ hasText: "左侧便签" });
    const right = notes(b).filter({ hasText: "右侧便签" });
    await notes(a)
      .filter({ hasText: "左侧便签" })
      .click({ position: { x: 35, y: 25 } });
    await notes(a2)
      .filter({ hasText: "右侧便签" })
      .click({ position: { x: 35, y: 25 } });
    await expect(left.locator(".remote-selection")).toHaveCount(1);
    await expect(right.locator(".remote-selection")).toHaveCount(1);
    const aCursor = b.locator(".remote-cursor").filter({ hasText: "松果一" });
    await expect(aCursor).toHaveCount(1);
    const canvas = await stage(a).boundingBox();
    if (!canvas) throw new Error("Expected a visible canvas");
    const latency: number[] = [];
    for (let sample = 0; sample < 20; sample++) {
      const x = sample % 2 === 0 ? 390 : 450;
      const began = Date.now();
      await a.mouse.move(canvas.x + x, canvas.y + 120);
      await expect
        .poll(
          () =>
            aCursor.evaluate((node) =>
              Math.round(
                new DOMMatrixReadOnly((node as HTMLElement).style.transform)
                  .m41,
              ),
            ),
          { timeout: 1000, intervals: [16, 16, 32] },
        )
        .toBe(x);
      latency.push(Date.now() - began);
    }
    const p95 = latency.sort((left, right) => left - right)[18]!;
    expect(p95).toBeLessThanOrEqual(250);
    console.log(`Cursor p95 from 20 moves: ${p95} ms`);

    await a.close();
    await expect(member(b, "松果一")).toHaveCount(0, { timeout: 2000 });
    await expect(aCursor).toHaveCount(0);
    await expect(left.locator(".remote-selection")).toHaveCount(0);
    await expect(member(b, "松果")).toHaveCount(1);
    await expect(right.locator(".remote-selection")).toHaveCount(1);
    expect(diagnostics).toEqual({ csp: [], errors: [] });

    await a2.evaluate(() => {
      Object.defineProperty(navigator, "clipboard", { value: undefined });
    });
    await a2.getByRole("button", { name: "邀请协作" }).click();
    await expect(a2.getByRole("textbox", { name: "邀请链接" })).toHaveValue(
      a2.url(),
    );
  });
});

test("replays a full 500-ID Awareness frame and clears silent peers in two heartbeat phases", async ({
  page,
  browser,
  baseURL,
}) => {
  test.setTimeout(42_000);
  const frames = watchFrames(page);
  const room = await createBoard(page);
  const ids = Array.from({ length: 500 }, () => randomUUID());
  const bytes = presence(4_000_123_000, "静默甲", ids);
  expect(bytes.byteLength).toBeLessThanOrEqual(MAX_AWARENESS_FRAME_BYTES);
  console.log(`500-ID Awareness frame: ${bytes.byteLength} bytes`);
  if (!baseURL) throw new Error("Expected Compose origin");
  function connect() {
    const url = new URL(room.replace("/r/", "/ws/"), baseURL);
    url.protocol = "ws:";
    const socket = new RawSocket(url, { origin: baseURL!, autoPong: false });
    let answering = true;
    socket.on("error", () => undefined);
    socket.on("ping", (payload: Buffer) => {
      if (answering) socket.pong(payload);
    });
    return {
      socket,
      opened: new Promise<void>((resolve, reject) => {
        socket.once("open", resolve);
        socket.once("error", reject);
      }),
      ping: new Promise<void>((resolve) => socket.once("ping", resolve)),
      silent() {
        answering = false;
      },
    };
  }

  const a = connect();
  const b = connect();
  function selection(wire: ReturnType<typeof watchFrames>): string[] {
    for (const frame of wire.received) {
      if (frame.type !== FrameType.AWARENESS) continue;
      const decoder = read.createDecoder(frame.payload);
      if (
        read.readVarUint(decoder) !== 1 ||
        read.readVarUint(decoder) !== 4_000_123_000
      )
        continue;
      read.readVarUint(decoder);
      const state: { selection?: string } | null = JSON.parse(
        read.readVarString(decoder),
      );
      if (state?.selection) return decodeUuidSelection(state.selection);
    }
    return [];
  }
  try {
    await Promise.all([a.opened, b.opened]);
    a.socket.send(bytes);
    b.socket.send(presence(4_000_123_001, "静默乙"));
    await expect(member(page, "静默甲")).toHaveCount(1);
    await expect(member(page, "静默乙")).toHaveCount(1);
    await expect.poll(() => selection(frames)).toEqual(ids);
    await withGuest(browser, baseURL, async (fresh) => {
      const freshFrames = watchFrames(fresh);
      await openBoard(fresh, room);
      await expect.poll(() => selection(freshFrames)).toEqual(ids);
      await expect(member(fresh, "静默甲")).toHaveCount(1);
    });

    await Promise.all([
      a.ping.then(async () => {
        a.silent();
        await expect(member(page, "静默甲")).toHaveCount(0, {
          timeout: 15_000,
        });
      }),
      b.ping.then(async () => {
        await delay(3500);
        b.silent();
        await expect(member(page, "静默乙")).toHaveCount(0, {
          timeout: 15_000,
        });
      }),
    ]);
  } finally {
    a.socket.terminate();
    b.socket.terminate();
  }
});

test("member panels share one slot and Escape keeps the board selection", async ({
  page,
  context,
}) => {
  const path = await createBoard(page);
  await addNote(page, 320, 280, "一起讨论");
  const guests = await Promise.all(
    Array.from({ length: 4 }, () => context.newPage()),
  );
  await Promise.all(guests.map((guest) => openBoard(guest, path)));
  const more = page.getByRole("button", { name: "更多在线成员" });
  const rename = page.getByRole("button", { name: "修改访客昵称" });
  const name = page.getByRole("textbox", { name: "访客昵称" });
  await more.click();
  await expect(more).toHaveAttribute("aria-expanded", "true");
  await rename.click();
  await expect(more).toHaveAttribute("aria-expanded", "false");
  await expect(name).toBeFocused();
  await name.fill("临时改名");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "保存昵称" })).toBeFocused();
  await page.keyboard.press("Delete");
  await page.keyboard.press("p");
  await expect(page.locator(".sticky-note")).toHaveCount(1);
  await expect(stage(page)).toHaveClass(/tool-select/);
  await page.keyboard.press("Escape");
  await expect(name).toBeHidden();
  await expect(rename).toBeFocused();
  await expect(page.getByRole("toolbar", { name: "便签操作" })).toBeVisible();
  await rename.click();
  await more.click();
  await expect(name).toBeHidden();
  await expect(more).toHaveAttribute("aria-expanded", "true");
  await stage(page).click({ position: { x: 840, y: 420 } });
  await expect(more).toHaveAttribute("aria-expanded", "false");

  await more.click();
  await expect(more).toHaveAttribute("aria-expanded", "true");
  await guests[3]!.close();
  await expect(more).toBeHidden();
  await openBoard(await context.newPage(), path);
  await expect(more).toHaveAttribute("aria-expanded", "false");
});
