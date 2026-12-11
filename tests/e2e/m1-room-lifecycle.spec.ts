import { randomUUID } from "node:crypto";
import { WsCloseCode } from "../../packages/shared/src/protocol";
import {
  arrows,
  createBoard,
  expect,
  notes,
  stage,
  test,
  watchBrowser,
} from "./helpers/board";

test("creates an empty board and rejects missing rooms through all three entry points", async ({
  page,
  request,
}) => {
  const diagnostics = await watchBrowser(page);
  await createBoard(page);
  await expect(notes(page)).toHaveCount(0);
  await expect(arrows(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "编辑白板标题" })).toHaveText(
    "未命名白板",
  );

  const id = randomUUID().replaceAll("-", "");
  const missing = await page.goto("/r/" + id);
  expect(missing?.status()).toBe(200);
  await expect(page.getByRole("heading")).toHaveText("白板不存在或已过期");
  await expect(stage(page)).toHaveCount(0);
  const info = await request.get("/api/rooms/" + id);
  expect(info.status()).toBe(404);
  expect(await info.json()).toEqual({ code: "ROOM_NOT_FOUND" });

  const code = await page.evaluate((roomId) => {
    const url = new URL("/ws/" + roomId, location.href);
    url.protocol = "ws:";
    return new Promise<number>((resolve) => {
      const socket = new WebSocket(url);
      socket.onclose = (event) => resolve(event.code);
    });
  }, id);
  expect(code).toBe(WsCloseCode.ROOM_NOT_FOUND);
  expect((await request.get("/api/rooms/" + id)).status()).toBe(404);
  await expect(page.getByRole("link", { name: "返回入口页" })).toBeVisible();
  expect(diagnostics).toEqual({ csp: [], errors: [] });
});
