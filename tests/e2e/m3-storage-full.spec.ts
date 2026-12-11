import { createRequire } from "node:module";
import type { Page } from "@playwright/test";
import type { getRoomRoots } from "../../packages/shared/src/crdt-schema";
import {
  encodeSyncFrames,
  FrameType,
} from "../../packages/shared/src/protocol";
import {
  addNote,
  controlNetwork,
  createBoard,
  editor,
  expect,
  notes,
  noteText,
  openBoard,
  test,
  watchFrames,
  withGuest,
} from "./helpers/board";

const require = createRequire(
  new URL("../../packages/shared/package.json", import.meta.url),
);
type Doc = Parameters<typeof getRoomRoots>[0];
type Element = NonNullable<
  ReturnType<ReturnType<typeof getRoomRoots>["elements"]["get"]>
>;
const crdt = require("yjs") as {
  Doc: new () => Doc;
  Map: new (values: [string, unknown][]) => Element;
  Text: new (text: string) => unknown;
  encodeStateAsUpdate(doc: Doc): Uint8Array;
};
const encoding = require("lib0/encoding") as {
  encode(write: (encoder: unknown) => void): Uint8Array;
  writeVarUint(encoder: unknown, value: number): void;
  writeVarUint8Array(encoder: unknown, value: Uint8Array): void;
};

const noteTool = (page: Page) =>
  page.getByRole("button", { name: "便签", exact: true });
const recheck = (page: Page) => page.getByRole("button", { name: "重新检查" });

const nearCapacity = [
  ["保留", 3_798_000, 100],
  ["可删除", 393_000, 380],
] as const;

async function seedNotes(
  page: Page,
  rows: readonly (readonly [label: string, size: number, x: number])[],
  expectedCode = 1000,
) {
  const doc = new crdt.Doc();
  try {
    const elements = doc.getMap<Element>("elements");
    for (const [label, size, x] of rows) {
      const id = crypto.randomUUID();
      elements.set(
        id,
        new crdt.Map([
          ["type", "sticky"],
          ["x", x],
          ["y", 125],
          ["text", new crdt.Text(label + "a".repeat(size))],
        ]),
      );
    }
    const payload = encoding.encode((encoder) => {
      encoding.writeVarUint(encoder, 2);
      encoding.writeVarUint8Array(encoder, crdt.encodeStateAsUpdate(doc));
    });
    const frames = encodeSyncFrames(payload, 1, 1).map((frame) =>
      Buffer.from(frame).toString("base64"),
    );
    const result = await page.evaluate(
      async ({ frames, ackType }) => {
        const url = new URL(
          location.pathname.replace("/r/", "/ws/"),
          location.href,
        );
        url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
        return await new Promise<{ code: number; acked: boolean }>(
          (resolve, reject) => {
            const socket = new WebSocket(url);
            let acked = false;
            socket.binaryType = "arraybuffer";
            socket.onopen = () => {
              for (const frame of frames) {
                socket.send(
                  Uint8Array.from(atob(frame), (char) => char.charCodeAt(0)),
                );
              }
            };
            socket.onmessage = ({ data }) => {
              if (new Uint8Array(data as ArrayBuffer)[0] === ackType) {
                acked = true;
                socket.close(1000);
              }
            };
            socket.onerror = () => reject(new Error("Capacity fixture failed"));
            socket.onclose = ({ code }) => resolve({ code, acked });
          },
        );
      },
      { frames, ackType: FrameType.SYNC_ACK },
    );
    expect(result).toEqual({
      code: expectedCode,
      acked: expectedCode === 1000,
    });
  } finally {
    doc.destroy();
  }
}

const isUnloadBlocked = (page: Page) =>
  page.evaluate(() => {
    const event = new Event("beforeunload", { cancelable: true });
    return !window.dispatchEvent(event);
  });

test("three tabs converge after an offline write is rejected with 4413", async ({
  page: a,
  browser,
  baseURL,
}) => {
  test.setTimeout(80_000);
  const network = await controlNetwork(a);
  const wire = watchFrames(a);
  const room = await createBoard(a);
  await withGuest(browser, baseURL, async (b) => {
    await openBoard(b, room);
    await seedNotes(b, nearCapacity);
    await expect(notes(a)).toHaveCount(2);
    await expect(notes(b)).toHaveCount(2);
    const authoritative = (await noteText(notes(a)).allTextContents()).sort();
    await network.disconnect();
    await expect(a.getByText("连接已中断，正在重新连接。")).toBeVisible();
    await addNote(a, 680, 330, "溢".repeat(1_800));
    expect(await isUnloadBlocked(a)).toBe(true);
    await expect(notes(a)).toHaveCount(3);
    await network.reconnect();
    await expect(a.getByText(/这批改动未保存/)).toBeVisible();
    await expect(recheck(a)).toBeEnabled();
    await expect(recheck(b)).toBeEnabled();
    await expect(notes(a)).toHaveCount(2);
    await withGuest(browser, baseURL, async (c) => {
      await openBoard(c, room);
      await expect(notes(c)).toHaveCount(2);
      for (const page of [a, b, c]) {
        await expect(noteTool(page)).toBeDisabled();
        expect((await noteText(notes(page)).allTextContents()).sort()).toEqual(
          authoritative,
        );
      }
    });
    expect(await isUnloadBlocked(a)).toBe(false);
    const fullMessages = () =>
      wire.received.filter(
        (frame) =>
          frame.type === FrameType.CTRL &&
          frame.message.type === "ROOM_STORAGE_FULL",
      ).length;
    const previous = fullMessages();
    await recheck(a).click();
    await expect.poll(fullMessages).toBeGreaterThan(previous);
    await expect(noteTool(a)).toBeDisabled();
  });
});

test("a lone member can delete to recover from room capacity", async ({
  page: a,
}) => {
  const wire = watchFrames(a);
  const room = await createBoard(a);
  await seedNotes(a, nearCapacity);
  await seedNotes(a, [["溢出", 5_000, 680]], 4413);
  await expect(recheck(a)).toBeEnabled();
  await expect(notes(a)).toHaveCount(2);
  await expect
    .poll(async () => {
      const response = await a.request.get(room.replace("/r/", "/api/rooms/"));
      return (await response.json()).activeConnections as number;
    })
    .toBe(1);
  const removable = notes(a).filter({ hasText: "可删除" });
  await removable.click({ position: { x: 40, y: 25 } });
  await a.keyboard.press("Delete");
  await expect(notes(a)).toHaveCount(1);
  await expect(recheck(a)).toHaveCount(0);
  await expect(noteTool(a)).toBeEnabled();
  expect(
    wire.received.some(
      (frame) =>
        frame.type === FrameType.CTRL && frame.message.type === "ROOM_WRITABLE",
    ),
  ).toBe(true);
  await addNote(a, 675, 330, "恢复后新增");
  await expect(notes(a)).toHaveCount(2);
});

test("an oversized offline batch resets to the server document inside Chromium", async ({
  page,
}) => {
  test.setTimeout(80_000);
  const network = await controlNetwork(page);
  const wire = watchFrames(page);
  await createBoard(page);
  await expect(noteTool(page)).toBeEnabled();
  await network.disconnect();
  const local = await addNote(page, 200, 170, "离线草稿");
  await local.dblclick({ position: { x: 40, y: 25 } });
  await editor(page).evaluate((element) => {
    const replacements = ["😀".repeat(2_000), "🐙".repeat(2_000)];
    // The text undo history retains each 8,000-byte replacement in the Step2 diff.
    for (let index = 0; index < 550; index++) {
      element.textContent = index % 2 ? replacements[0]! : replacements[1]!;
      element.dispatchEvent(new InputEvent("input", { bubbles: true }));
    }
  });
  await editor(page).press("Escape");
  expect(await isUnloadBlocked(page)).toBe(true);
  const offset = wire.received.length;
  await network.reconnect();
  await expect(page.getByText(/这批改动未保存/)).toBeVisible();
  await expect(notes(page)).toHaveCount(0);
  await expect(noteTool(page)).toBeEnabled();
  expect(await isUnloadBlocked(page)).toBe(false);
  expect(
    wire.received
      .slice(offset)
      .some(
        (frame) =>
          frame.type === FrameType.CTRL &&
          frame.message.type === "ROOM_STORAGE_FULL",
      ),
  ).toBe(false);
});
