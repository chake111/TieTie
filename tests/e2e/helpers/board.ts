import {
  test as playwright,
  expect,
  type Browser,
  type Locator,
  type Page,
  type WebSocketRoute,
} from "@playwright/test";
import {
  decodeFrame,
  FrameType,
  type ProtocolFrame,
} from "../../../packages/shared/src/protocol";
import { withCompose, type ComposeStack } from "./compose";

export const test = playwright.extend<object, { stack: ComposeStack }>({
  stack: [
    // eslint-disable-next-line no-empty-pattern -- Playwright reads fixture dependencies from this pattern.
    async ({}, use) => {
      // All tabs and tests in the worker share one proxy IP and lookup budget.
      await withCompose(use, { browserSuite: true, getRoomRatePerMinute: 240 });
    },
    { scope: "worker", timeout: 180_000 },
  ],
  baseURL: async ({ stack }, use) => {
    await use(stack.origin);
  },
});

export { expect };

export const stage = (page: Page) =>
  page.getByRole("region", { name: "白板画布" });
export const notes = (page: Page) =>
  page.getByRole("article", { name: "便签" });
export const arrows = (page: Page) => page.locator("[data-arrow-path]");
export const editor = (page: Page) =>
  page.getByRole("textbox", { name: "编辑便签" });
export const noteText = (note: Locator) => note.locator(".note-text");

export async function createBoard(page: Page): Promise<string> {
  await page.goto("/");
  await page.getByRole("button", { name: "新建白板" }).click();
  await expect(stage(page)).toBeVisible();
  return new URL(page.url()).pathname;
}

export async function openBoard(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await expect(stage(page)).toBeVisible();
}

export async function withGuest(
  browser: Browser,
  baseURL: string | undefined,
  visit: (page: Page) => Promise<void>,
): Promise<void> {
  const context = await browser.newContext({ baseURL });
  try {
    await visit(await context.newPage());
  } finally {
    await context.close();
  }
}

export async function addNote(
  page: Page,
  x: number,
  y: number,
  text = "",
): Promise<Locator> {
  const tool = page.getByRole("button", { name: "便签", exact: true });
  await tool.click();
  const box = await stage(page).boundingBox();
  if (!box) throw new Error("Board canvas missing");
  // Pan the intended world point clear of the creation palette, then
  // restore the camera so absolute geometry assertions stay meaningful.
  const palette = await page.locator(".new-note").boundingBox();
  const shift =
    palette &&
    box.x + x >= palette.x &&
    box.x + x < palette.x + palette.width &&
    box.y + y >= palette.y &&
    box.y + y < palette.y + palette.height
      ? Math.ceil(palette.width + 32)
      : 0;
  async function pan(dx: number) {
    await page.mouse.move(520, 470);
    await page.mouse.down({ button: "middle" });
    await page.mouse.move(520 + dx, 470, { steps: 4 });
    await page.mouse.up({ button: "middle" });
  }
  if (shift) await pan(shift);
  await page.mouse.click(box.x + x + shift, box.y + y);
  await expect(tool).toHaveAttribute("aria-pressed", "false");
  const selected = notes(page).and(page.locator(".is-selected"));
  await expect(editor(page)).toBeFocused();
  if (text) {
    await editor(page).fill(text);
    await editor(page).press("Escape");
  } else await editor(page).blur();
  if (shift) await pan(-shift);
  await expect(noteText(selected)).toHaveText(text);
  return notes(page).nth((await notes(page).count()) - 1);
}

// Following the caret in a long note can leave the next target off screen.
export async function revealNoteStart(note: Locator) {
  const mouse = note.page().mouse;
  for (let i = 0; i < 20; i++) {
    const target = await note.boundingBox();
    if (!target) throw Error("Missing note");
    if (target.y >= 125 && target.y < 560) return;
    const dy = Math.max(-260, Math.min(260, 260 - target.y));
    await mouse.move(990, 360);
    await mouse.down({ button: "middle" });
    await mouse.move(990, 360 + dy, { steps: 2 });
    await mouse.up({ button: "middle" });
  }
  throw Error("Note did not enter the viewport");
}

export async function watchBrowser(page: Page) {
  const csp: string[] = [];
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error" && message.text().startsWith("CSP test ")) {
      csp.push(message.text());
    }
  });
  await page.addInitScript(() => {
    window.addEventListener("securitypolicyviolation", (event) => {
      console.error("CSP test " + event.violatedDirective);
    });
  });
  return { csp, errors };
}

export function watchFrames(page: Page) {
  const sent: ProtocolFrame[] = [];
  const received: ProtocolFrame[] = [];
  const acks: { sequence: number; receivedAtMs: number }[] = [];
  page.on("websocket", (socket) => {
    socket.on("framesent", ({ payload }) => {
      if (typeof payload !== "string") sent.push(decodeFrame(payload));
    });
    socket.on("framereceived", ({ payload }) => {
      if (typeof payload === "string") return;
      const frame = decodeFrame(payload);
      received.push(frame);
      if (frame.type === FrameType.SYNC_ACK) {
        acks.push({ sequence: frame.ackedSeq, receivedAtMs: Date.now() });
      }
    });
  });
  return { sent, received, acks };
}

export function lastWrite(frames: ProtocolFrame[]): number {
  return frames.reduce(
    (seq, frame) =>
      frame.type === FrameType.SYNC || frame.type === FrameType.SYNC_CHUNK
        ? Math.max(seq, frame.clientSeq)
        : seq,
    0,
  );
}

export async function waitForAck(
  wire: ReturnType<typeof watchFrames>,
  seq: number,
  offset = 0,
) {
  const find = () =>
    wire.acks.slice(offset).findLast(({ sequence }) => sequence === seq);
  expect(seq).toBeGreaterThan(0);
  await expect.poll(() => find()?.sequence).toBe(seq);
  return find()!.receivedAtMs;
}

export async function controlNetwork(page: Page) {
  let offline = false;
  let active: WebSocketRoute | undefined;
  let server: WebSocketRoute | undefined;
  await page.routeWebSocket("**/ws/*", (socket) => {
    if (offline) {
      void socket.close({ code: 1001 });
    } else {
      active = socket;
      server = socket.connectToServer();
    }
  });
  return {
    async disconnect() {
      offline = true;
      // Tell the app it lost the connection. The real browser socket
      // requires a client-initiated close code on the server-facing half.
      await Promise.all([
        active?.close({ code: 1001 }),
        server?.close({ code: 1000 }),
      ]);
      await page.context().setOffline(true);
    },
    async reconnect() {
      await page.context().setOffline(false);
      offline = false;
    },
  };
}
