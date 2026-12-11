import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { test } from "@playwright/test";
import {
  addNote,
  arrows,
  createBoard,
  editor,
  expect,
  notes,
  noteText,
  openBoard,
  watchBrowser,
  withGuest,
} from "./helpers/board";
import { withCompose } from "./helpers/compose";
import { crdt, rawRoom, submitRoomDoc } from "./helpers/raw-room";

const markup = '<img alt="纯文本检查">';

test("renders synchronized markup as text and clamps rejected CRDT fields", async ({
  browser,
}) => {
  test.setTimeout(90_000);
  await withCompose(async (stack) => {
    await withGuest(browser, stack.origin, async (a) => {
      const aIssues = await watchBrowser(a);
      const room = await createBoard(a);
      await a.getByRole("button", { name: "编辑白板标题" }).click();
      const title = a.getByRole("textbox", { name: "编辑白板标题" });
      await title.fill(markup);
      await title.press("Enter");
      await withGuest(browser, stack.origin, async (b) => {
        const bIssues = await watchBrowser(b);
        const doc = new crdt.Doc();
        const zoneId = randomUUID();
        const targetId = randomUUID();
        const nearId = randomUUID();
        try {
          doc.getMap("zones").set(
            zoneId,
            new crdt.Map([
              ["title", new crdt.Text(markup)],
              ["x", 160],
              ["y", 155],
            ]),
          );
          doc.getMap("elements").set(
            targetId,
            new crdt.Map([
              ["x", 400],
              ["y", 200],
              ["type", "sticky"],
              ["text", new crdt.Text(markup)],
            ]),
          );
          doc.getMap("elements").set(
            nearId,
            new crdt.Map([
              ["x", NaN],
              ["y", 1e30],
              ["type", "sticky"],
              ["color", "unknown"],
              ["fontSize", 900],
              ["text", new crdt.Text("规范化")],
            ]),
          );
          doc.getMap("arrows").set(
            randomUUID(),
            new crdt.Map([
              ["fromId", nearId],
              ["toId", targetId],
              ["label", new crdt.Text(markup)],
            ]),
          );
          doc.getMap("arrows").set(
            randomUUID(),
            new crdt.Map([
              ["fromId", zoneId],
              ["toId", targetId],
              ["label", new crdt.Text("非法端点")],
            ]),
          );
          doc.getMap("strokes").set(
            randomUUID(),
            new crdt.Map([
              ["points", Array.from({ length: 2200 }, (_, index) => index)],
              ["color", "unknown"],
            ]),
          );
          doc.getMap("comments").set(
            randomUUID(),
            new crdt.Map([
              ["x", 690],
              ["y", 240],
              ["text", new crdt.Text(markup)],
            ]),
          );
          await submitRoomDoc(stack.origin, room, doc);
        } finally {
          doc.destroy();
        }
        await openBoard(b, room);
        await expect(
          b.getByRole("button", { name: "编辑白板标题" }),
        ).toHaveText(markup);
        for (const selector of [
          ".zone-title",
          ".arrow-label",
          ".comment-body",
        ]) {
          await expect(b.locator(selector)).toHaveText(markup);
          await expect(b.locator(selector).locator("img")).toHaveCount(0);
        }
        await expect(arrows(b)).toHaveCount(1);
        await expect(b.getByText("非法端点", { exact: true })).toHaveCount(0);
        const forged = notes(b).filter({ hasText: "规范化" });
        const paint = await forged.evaluate((node) => ({
          transform: getComputedStyle(node).transform,
          color: getComputedStyle(node).backgroundColor,
          fontSize: getComputedStyle(node.querySelector(".note-text")!)
            .fontSize,
        }));
        const ordinary = notes(b).filter({ hasText: markup });
        const ordinaryStyle = await ordinary.evaluate((node) => ({
          color: getComputedStyle(node).backgroundColor,
          fontSize: getComputedStyle(node.querySelector(".note-text")!)
            .fontSize,
        }));
        expect(paint).toMatchObject(ordinaryStyle);
        expect(paint.transform).toBe("matrix(1, 0, 0, 1, 0, 50000)");
        const stroke = b.locator("[data-stroke-path]");
        await expect(stroke).toHaveCount(1);
        await expect(stroke).toHaveAttribute("d", / L 1998 1999$/);
        await expect(noteText(ordinary)).toHaveText(markup);
        await expect(ordinary.locator("img")).toHaveCount(0);

        await a.getByRole("button", { name: "修改访客昵称" }).click();
        await a
          .getByRole("textbox", { name: "访客昵称" })
          .fill("A\u202e<img>B");
        await a.getByRole("button", { name: "保存昵称" }).click();
        await expect(
          b.getByRole("img", { name: "A<img>B", exact: true }),
        ).toBeVisible();
        const pasted = await addNote(a, 655, 425);
        await pasted.dblclick({ position: { x: 40, y: 25 } });
        await editor(a).evaluate((element) => {
          const transfer = new DataTransfer();
          transfer.setData("text/plain", "粘贴只保留纯文本");
          transfer.setData(
            "text/html",
            '<b style="color: red">富文本</b><script type="application/json">{"fixture":true}</script>',
          );
          element.dispatchEvent(
            new ClipboardEvent("paste", {
              clipboardData: transfer,
              bubbles: true,
            }),
          );
        });
        await editor(a).press("Escape");
        await expect(
          noteText(notes(b).filter({ hasText: "粘贴只保留纯文本" })),
        ).toHaveText("粘贴只保留纯文本");
        const response = await b.request.get(room);
        expect(response.headers()["referrer-policy"]).toBe("no-referrer");
        const csp = response.headers()["content-security-policy"];
        for (const directive of [
          "script-src 'self'",
          "style-src-attr 'none'",
          "object-src 'none'",
          "base-uri 'none'",
          "frame-ancestors 'none'",
        ])
          expect(csp).toContain(directive);
        expect(csp).not.toContain("unsafe-inline");
        expect([aIssues, bIssues]).toEqual([
          { csp: [], errors: [] },
          { csp: [], errors: [] },
        ]);
      });
    });
  });
});

test("rejects external Origin and oversize frames while redacting room credentials through 502", async ({
  request,
}) => {
  test.setTimeout(75_000);
  await withCompose(async (stack) => {
    const created = await request.post(stack.origin + "/api/rooms");
    expect(created.status()).toBe(201);
    const { roomId } = (await created.json()) as { roomId: string };
    const room = "/r/" + roomId;
    const denied = rawRoom(stack.origin, room, "http://127.0.0.1:1");
    const status = await new Promise<number>((resolve) => {
      denied.once("unexpected-response", (_request, response) => {
        response.resume();
        denied.terminate();
        resolve(response.statusCode);
      });
    });
    expect(status).toBe(403);
    const socket = rawRoom(stack.origin, room);
    const closed = once(socket, "close");
    socket.once("open", () => socket.send(new Uint8Array(65_537)));
    expect((await closed)[0]).toBe(1009);

    expect((await stack.terminate()).exitCode).toBe(0);
    const upstream = await request.get(
      stack.origin + "/ws/" + roomId + "?check=" + roomId,
      {
        headers: { Referer: stack.origin + room },
      },
    );
    expect(upstream.status()).toBe(502);
    const logs = await stack.readLogs();
    expect(Object.values(logs).some((log) => log.includes(roomId))).toBe(false);
    expect(logs.app).toMatch(/"event":"shutdown"/);
    for (const log of [logs.access, logs.runtime]) {
      const lines = log.split("\n").map((line) => JSON.parse(line));
      expect(lines.some((line) => line.status === 502)).toBe(true);
      expect(
        lines.some((line) => line.request?.uri || line.request?.headers),
      ).toBe(false);
    }
  });
});
