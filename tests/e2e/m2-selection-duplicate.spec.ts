import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import type { Locator, Page } from "@playwright/test";
import type { getRoomRoots } from "../../packages/shared/src/crdt-schema";
import {
  encodeSyncFrames,
  FrameType,
} from "../../packages/shared/src/protocol";
import {
  addNote,
  arrows,
  createBoard,
  expect,
  notes,
  openBoard,
  stage,
  test,
  watchFrames,
  withGuest,
} from "./helpers/board";

const require = createRequire(
  new URL("../../packages/shared/package.json", import.meta.url),
);
type Doc = Parameters<typeof getRoomRoots>[0];
type ElementMap = NonNullable<
  ReturnType<ReturnType<typeof getRoomRoots>["elements"]["get"]>
>;
const crdt = require("yjs") as {
  Doc: new () => Doc;
  Map: new (values: [string, unknown][]) => ElementMap;
  encodeStateAsUpdate(doc: Doc): Uint8Array;
};
const encoding = require("lib0/encoding") as {
  encode(write: (encoder: unknown) => void): Uint8Array;
  writeVarUint(encoder: unknown, value: number): void;
  writeVarUint8Array(encoder: unknown, value: Uint8Array): void;
};

async function bounds(locator: Locator) {
  const rect = await locator.boundingBox();
  if (!rect) throw new Error("Expected a visible board object");
  return rect;
}

async function drag(
  page: Page,
  from: { x: number; y: number },
  dx: number,
  dy: number,
) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + dx, from.y + dy, { steps: 5 });
  await page.mouse.up();
}

async function seedNotes(page: Page, count: number) {
  const doc = new crdt.Doc();
  try {
    const elements = doc.getMap<ElementMap>("elements");
    for (let index = 0; index < count; index++) {
      const id = randomUUID();
      elements.set(
        id,
        new crdt.Map([
          ["type", "sticky"],
          ["x", 140 + (index % 25) * 200],
          ["y", 120 + Math.floor(index / 25) * 205],
        ]),
      );
    }
    const payload = encoding.encode((encoder) => {
      encoding.writeVarUint(encoder, 2);
      encoding.writeVarUint8Array(encoder, crdt.encodeStateAsUpdate(doc));
    });
    await page.evaluate(
      async ({ frames, ackType }) => {
        const url = new URL(
          location.pathname.replace("/r/", "/ws/"),
          location.href,
        );
        url.protocol = "ws:";
        await new Promise<void>((resolve, reject) => {
          const socket = new WebSocket(url);
          socket.binaryType = "arraybuffer";
          socket.onopen = () => {
            for (const frame of frames) socket.send(new Uint8Array(frame));
          };
          socket.onmessage = ({ data }) => {
            if (new Uint8Array(data as ArrayBuffer)[0] === ackType) {
              socket.close();
              resolve();
            }
          };
          socket.onerror = () =>
            reject(new Error("Test fixture connection failed"));
          socket.onclose = () =>
            reject(new Error("Test fixture closed before ACK"));
        });
      },
      {
        frames: encodeSyncFrames(payload, 1, 1).map((frame) =>
          Array.from(frame),
        ),
        ackType: FrameType.SYNC_ACK,
      },
    );
  } finally {
    doc.destroy();
  }
}

test("marquees inside a zone, moves and duplicates the selection, then deletes it atomically", async ({
  page: a,
  browser,
  baseURL,
}) => {
  const room = await createBoard(a);
  const aStage = await bounds(stage(a));
  await a.keyboard.press("f");
  await stage(a).click({ position: { x: 290, y: 115 } });
  const zone = a.getByRole("region", { name: "背景分区" });
  const originZone = await bounds(zone);
  await addNote(a, 317, 230, "一号");
  await addNote(a, 523, 230, "二号");
  const one = notes(a).filter({ hasText: "一号" }).first();
  const two = notes(a).filter({ hasText: "二号" }).first();
  await a.keyboard.press("o");
  await stage(a).click({ position: { x: 890, y: 235 } });
  const external = a.getByRole("article", { name: "圆形" });
  await a.keyboard.press("l");
  await one.click({ position: { x: 32, y: 30 } });
  await two.click({ position: { x: 32, y: 30 } });
  await a.keyboard.press("l");
  await two.click({ position: { x: 32, y: 30 } });
  await external.click();
  await expect(arrows(a)).toHaveCount(2);

  await withGuest(browser, baseURL, async (b) => {
    await openBoard(b, room);
    const selected = () => a.locator(".layer-elements .is-selected");
    const marquee = () =>
      drag(a, { x: aStage.x + 305, y: aStage.y + 186 }, 408, 265);
    await marquee();
    await expect(selected()).toHaveCount(2);
    await expect(zone).not.toHaveClass(/is-selected/);
    await expect(external).not.toHaveClass(/is-selected/);
    await expect(b.locator(".remote-selection")).toHaveCount(2);

    await one.click({ position: { x: 32, y: 30 }, modifiers: ["Shift"] });
    await expect(selected()).toHaveCount(1);
    await one.click({ position: { x: 32, y: 30 }, modifiers: ["Shift"] });
    await expect(selected()).toHaveCount(2);
    await a.keyboard.press("Control+a");
    await expect(selected()).toHaveCount(3);
    await expect(zone).not.toHaveClass(/is-selected/);
    await marquee();

    const before = await bounds(one);
    const prior = await bounds(two);
    const paths = await arrows(a).evaluateAll((nodes) =>
      nodes.map((node) => node.getAttribute("d")),
    );
    await a.mouse.move(before.x + 34, before.y + 34);
    await a.mouse.down();
    await a.mouse.move(before.x + 74, before.y + 62, { steps: 5 });
    await expect.poll(async () => (await bounds(two)).x).toBe(prior.x + 40);
    expect(
      await arrows(a).evaluateAll((nodes) =>
        nodes.map((node) => node.getAttribute("d")),
      ),
    ).not.toEqual(paths);
    expect((await bounds(notes(b).first())).x).toBe(before.x);
    await a.mouse.up();
    await expect
      .poll(async () => (await bounds(notes(b).last())).x)
      .toBe(prior.x + 40);
    await a.keyboard.press("Control+z");
    await expect
      .poll(async () => (await bounds(notes(b).last())).x)
      .toBe(prior.x);
    expect((await bounds(one)).x).toBe(before.x);

    await a.keyboard.press("Control+d");
    await expect(notes(b)).toHaveCount(4);
    await expect(arrows(b)).toHaveCount(3);
    await expect(selected()).toHaveCount(2);
    expect((await bounds(selected().first())).x).toBe(before.x + 24);
    await a.keyboard.press("Control+z");
    await expect(notes(b)).toHaveCount(2);
    await expect(arrows(b)).toHaveCount(2);

    await one.click({ position: { x: 32, y: 30 } });
    await a
      .getByRole("toolbar", { name: "便签操作" })
      .getByRole("button", { name: "复制" })
      .click();
    await expect(notes(b)).toHaveCount(3);
    await expect(selected()).toHaveCount(1);
    expect((await bounds(selected().first())).x).toBe(before.x + 24);
    await a.keyboard.press("Control+z");
    await expect(notes(b)).toHaveCount(2);

    await marquee();
    await a.keyboard.press("Delete");
    await expect(notes(b)).toHaveCount(0);
    await expect(arrows(b)).toHaveCount(0);
    await expect(b.getByRole("article", { name: "圆形" })).toHaveCount(1);
    expect(await bounds(zone)).toEqual(originZone);
    await a.keyboard.press("Control+z");
    await expect(notes(b)).toHaveCount(2);
    await expect(arrows(b)).toHaveCount(2);
  });
});

test("shows all 500 selected notes to both an online peer and a newly joined peer", async ({
  page: a,
  browser,
  baseURL,
}) => {
  const room = await createBoard(a);
  await seedNotes(a, 500);
  await expect(notes(a)).toHaveCount(500);
  await withGuest(browser, baseURL, async (b) => {
    const wire = watchFrames(b);
    await openBoard(b, room);
    await expect(notes(b)).toHaveCount(500);
    await a.keyboard.press("Control+a");
    await expect(a.locator(".layer-elements .is-selected")).toHaveCount(500);
    await expect(b.locator(".remote-selection")).toHaveCount(500);
    const offset = wire.received.length;
    await a.mouse.move(340, 280);
    await expect
      .poll(() =>
        wire.received
          .slice(offset)
          .some((frame) => frame.type === FrameType.CURSOR),
      )
      .toBe(true);
    await expect(b.locator(".remote-selection")).toHaveCount(500);
    await withGuest(browser, baseURL, async (fresh) => {
      await openBoard(fresh, room);
      await expect(fresh.locator(".remote-selection")).toHaveCount(500);
      await expect(fresh.locator(".remote-cursor")).toHaveCount(1);
      await a.keyboard.press("Escape");
      await expect(fresh.locator(".remote-selection")).toHaveCount(0);
      await expect(b.locator(".remote-selection")).toHaveCount(0);
    });
  });
});
