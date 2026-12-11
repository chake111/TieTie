import { test, type Page } from "@playwright/test";
import {
  addNote,
  createBoard,
  editor,
  expect,
  lastWrite,
  notes,
  noteText,
  openBoard,
  waitForAck,
  watchFrames,
  withGuest,
} from "./helpers/board";
import { withCompose } from "./helpers/compose";

async function simulateOffline(page: Page) {
  await page.addInitScript(() => {
    let offline = false;
    let socket: WebSocket | undefined;
    window.WebSocket = new Proxy(window.WebSocket, {
      construct(Native, args) {
        if (offline) throw new DOMException("Offline", "NetworkError");
        socket = Reflect.construct(Native, args) as WebSocket;
        return socket;
      },
    });
    window.addEventListener("test-offline", () => {
      offline = true;
      // Close the native transport so the server sees a real departure.
      socket?.close();
      socket?.dispatchEvent(new CloseEvent("close", { code: 1006 }));
    });
    window.addEventListener("test-online", () => {
      offline = false;
    });
  });
  return {
    async disconnect() {
      await page.evaluate(() =>
        window.dispatchEvent(new Event("test-offline")),
      );
      await page.context().setOffline(true);
    },
    async reconnect() {
      await page.context().setOffline(false);
      await page.evaluate(() => window.dispatchEvent(new Event("test-online")));
    },
  };
}

test("TTL deletes a disconnected room, preserves an online room and allows local text copying", async ({
  browser,
}) => {
  test.setTimeout(90_000);
  await withCompose(
    async (stack) => {
      await withGuest(browser, stack.origin, async (a) => {
        const network = await simulateOffline(a);
        const wire = watchFrames(a);
        const idle = await createBoard(a);
        await addNote(a, 240, 180, "离线后保留的正文");
        await waitForAck(wire, lastWrite(wire.sent));
        await withGuest(browser, stack.origin, async (b) => {
          const live = await createBoard(b);
          await addNote(b, 240, 180, "在线白板");
          await network.disconnect();
          await expect(a.getByText("连接已中断，正在重新连接。")).toBeVisible();
          await expect
            .poll(() => stack.storageCounts(), { timeout: 16_000 })
            .toMatchObject({ rooms: 1, objects: 1 });
          const api = (room: string) => room.replace("/r/", "/api/rooms/");
          expect((await b.request.get(api(idle))).status()).toBe(404);
          expect((await b.request.get(api(live))).status()).toBe(200);
          await addNote(b, 465, 185, "巡检后仍可编辑");
          await expect(notes(b)).toHaveCount(2);

          await network.reconnect();
          const notice = a.getByRole("alert").filter({
            hasText: "刷新或关闭页面后将清空",
          });
          await expect(notice).toBeVisible();
          await expect(
            notice.getByRole("link", { name: "返回入口页" }),
          ).toBeVisible();
          const create = notice.getByRole("button", { name: "新建白板" });
          await expect(create).toBeEnabled();
          await expect(
            a.getByRole("button", { name: "便签", exact: true }),
          ).toBeDisabled();
          const text = noteText(notes(a)).first();
          await text.dblclick();
          await expect(editor(a)).toHaveCount(0);
          await a.keyboard.press("Delete");
          await expect(notes(a)).toHaveCount(1);
          await text.click({ clickCount: 3, position: { x: 15, y: 10 } });
          await expect
            .poll(() => a.evaluate(() => window.getSelection()?.toString()))
            .toBe("离线后保留的正文");
          await a
            .context()
            .grantPermissions(["clipboard-read", "clipboard-write"]);
          await a.keyboard.press("Control+c");
          expect(await a.evaluate(() => navigator.clipboard.readText())).toBe(
            "离线后保留的正文",
          );
          const retried = await a
            .waitForEvent("websocket", { timeout: 1800 })
            .then(
              () => true,
              () => false,
            );
          expect(retried).toBe(false);
          await create.click();
          await expect(
            a.getByRole("button", { name: "便签", exact: true }),
          ).toBeEnabled();
          await expect(notes(a)).toHaveCount(0);
        });
      });
    },
    { idleTtlSeconds: 4, sweepIntervalMs: 200 },
  );
});

test("a first journaled note survives SIGKILL and the empty-room sweep after restart", async ({
  browser,
}) => {
  test.setTimeout(90_000);
  await withCompose(
    async (stack) => {
      let saved = "";
      await withGuest(browser, stack.origin, async (page) => {
        const wire = watchFrames(page);
        saved = await createBoard(page);
        expect((await page.request.post("/api/rooms")).status()).toBe(201);
        await addNote(page, 240, 180, "首张增量便签");
        await waitForAck(wire, lastWrite(wire.sent));
        await expect
          .poll(() => stack.storageCounts())
          .toMatchObject({
            rooms: 2,
            objects: 1,
            updates: 1,
          });
        expect((await stack.kill()).exitCode).toBe(137);
      });

      // Age both rooms past the empty TTL, within the regular idle TTL.
      await stack.ageRoomsAfterStop(3_601_000);
      await stack.start();
      await expect
        .poll(() => stack.storageCounts(), { timeout: 10_000 })
        .toMatchObject({ rooms: 1, objects: 1, updates: 1 });
      await withGuest(browser, stack.origin, async (page) => {
        await openBoard(page, saved);
        await expect(noteText(notes(page))).toHaveText("首张增量便签");
      });
    },
    { emptyRoomTtlHours: 1, sweepIntervalMs: 200 },
  );
});
