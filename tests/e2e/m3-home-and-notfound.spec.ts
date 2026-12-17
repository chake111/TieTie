import { randomUUID } from "node:crypto";
import { test as composeOnlyTest } from "@playwright/test";
import {
  addNote,
  createBoard,
  expect,
  lastWrite,
  notes,
  stage,
  test,
  waitForAck,
  watchBrowser,
  watchFrames,
  withGuest,
} from "./helpers/board";
import { withCompose } from "./helpers/compose";

test("flushes the latest cover on exit before its debounce expires", async ({
  page,
}) => {
  const wire = watchFrames(page);
  await createBoard(page);
  await page.clock.install();
  await page.clock.pauseAt(new Date(Date.now() + 1000));
  await addNote(page, 480, 320, "封面");
  await expect.poll(() => lastWrite(wire.sent)).toBeGreaterThan(0);
  await waitForAck(wire, lastWrite(wire.sent));
  await page.getByRole("link", { name: "返回入口页" }).click();
  await expect(page.locator(".mini-board rect")).toHaveCount(1);
  await page.reload();
  await expect(page.locator(".mini-board rect")).toHaveCount(1);
});

test("shares the canonical room link and reloads the creator tab", async ({
  page,
}) => {
  const wire = watchFrames(page);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: {
        async writeText(value: string) {
          if (sessionStorage.getItem("clipboard-blocked")) {
            throw new DOMException("Clipboard blocked", "NotAllowedError");
          }
          sessionStorage.setItem("clipboard-text", value);
        },
      },
    });
  });
  const room = await createBoard(page);
  const invite = page.url();
  await page.evaluate(() =>
    history.replaceState(
      history.state,
      "",
      location.pathname + "?marker=discard#discard",
    ),
  );
  const title = page.getByRole("button", { name: "编辑白板标题" });
  await title.click();
  const editor = page.getByRole("textbox", { name: "编辑白板标题" });
  await editor.fill("邀请刷新测试");
  await editor.press("Enter");
  await expect.poll(() => lastWrite(wire.sent)).toBeGreaterThan(0);
  await waitForAck(wire, lastWrite(wire.sent));
  const share = page.getByRole("button", { name: "邀请协作" });
  await share.click();
  await expect(page.getByText("邀请链接已复制")).toBeVisible();
  expect(
    await page.evaluate(() => sessionStorage.getItem("clipboard-text")),
  ).toBe(invite);
  await page.evaluate(() => sessionStorage.setItem("clipboard-blocked", "1"));
  await share.click();
  const manual = page.locator("#invite-url");
  await expect(manual).toHaveValue(invite);
  await expect(page.getByText("邀请链接已复制")).toBeHidden({ timeout: 1000 });
  await page.reload();
  await expect(stage(page)).toBeVisible();
  await expect(title).toHaveText("邀请刷新测试");
  expect(new URL(page.url()).pathname).toBe(room);
});

test("creates an empty board, joins by identifier and link, and keeps a removable visit", async ({
  page,
}) => {
  const issues = await watchBrowser(page);
  const room = await createBoard(page);
  const link = page.url();
  const id = room.split("/").at(-1)!;
  await expect(notes(page)).toHaveCount(0);
  await expect(page.getByText(/闲置 30 天/)).toHaveCount(0);

  await page.getByRole("button", { name: "快捷键" }).click();
  await expect(page.getByRole("dialog", { name: "快捷键说明" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  const title = page.getByRole("button", { name: "编辑白板标题" });
  await title.click();
  const titleEditor = page.getByRole("textbox", { name: "编辑白板标题" });
  await titleEditor.fill("旅行清单");
  await titleEditor.press("Enter");

  await page.evaluate(() => {
    window.addEventListener("beforeunload", (event) => event.preventDefault(), {
      once: true,
    });
  });
  page.once("dialog", (dialog) => dialog.dismiss());
  await page.getByRole("link", { name: "返回入口页" }).click();
  await expect(page).toHaveURL(link);
  await expect(stage(page)).toBeVisible();

  await page.getByRole("link", { name: "返回入口页" }).click();
  const recent = page.getByRole("listitem");
  await expect(recent).toContainText("旅行清单");
  await page.getByRole("button", { name: /保存期限，闲置 30 天/ }).click();
  await expect(page.locator("#retention-info")).toBeVisible();
  await expect(page.locator("#retention-info")).toContainText(
    "有内容的白板闲置 30 天",
  );
  await expect(page.locator("#retention-info")).toContainText(
    "空白板闲置 24 小时",
  );
  await page.keyboard.press("Escape");
  await expect(page.locator("#retention-info")).toBeHidden();
  await expect(recent).not.toContainText(id);
  const organize = recent.getByRole("button", { name: /整理白板/ });
  await organize.click();
  await expect(page.getByRole("dialog")).not.toContainText(id);
  const name = page.getByLabel("白板名称", { exact: true });
  await expect(name).toBeFocused();
  await name.fill("\u200e");
  await expect(
    page.getByRole("button", { name: "保存", exact: true }),
  ).toBeDisabled();
  await name.fill("旅行清单 · \u200e最新");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(organize).toBeFocused();
  await expect(recent).toContainText("旅行清单 · 最新");
  await expect(recent.locator("time")).toBeVisible();
  const join = page.getByRole("textbox", { name: "白板链接或房间 ID" });
  await join.fill("无效地址");
  await join.press("Enter");
  await expect(page.getByRole("alert")).toContainText("白板链接");
  await join.fill(id);
  await join.press("Enter");
  await expect(stage(page)).toBeVisible();
  await expect(page).toHaveURL(link);
  await expect(title).toHaveText("旅行清单 · 最新");

  await page.goBack();
  await expect(join).toBeVisible();
  await join.fill(link);
  await page.getByRole("button", { name: "加入房间" }).click();
  await expect(stage(page)).toBeVisible();
  await page.getByRole("link", { name: "返回入口页" }).click();
  await organize.click();
  await page.getByRole("button", { name: "从最近访问列表移除" }).click();
  await page.getByRole("button", { name: "确认移除" }).click();
  await expect(recent).toHaveCount(0);
  await page.reload();
  await expect(recent).toHaveCount(0);
  expect(issues).toEqual({ csp: [], errors: [] });
});

test("keeps visits from both tabs and respects removal while the other board stays open", async ({
  page: a,
  context,
}) => {
  const b = await context.newPage();
  const wire = watchFrames(b);
  await Promise.all([a.goto("/"), b.goto("/")]);
  await Promise.all(
    [a, b].map((page) =>
      page.getByRole("button", { name: "新建白板" }).click(),
    ),
  );
  for (const page of [a, b]) await expect(stage(page)).toBeVisible();
  const roomA = new URL(a.url()).pathname;
  const roomB = new URL(b.url()).pathname;
  await a.getByRole("link", { name: "返回入口页" }).click();
  const recent = a.getByRole("listitem");
  await expect(recent).toHaveCount(2);
  await recent
    .filter({ has: a.locator(`a[href="${roomB}"]`) })
    .getByRole("button", { name: /整理白板/ })
    .click();
  await a.getByRole("button", { name: "从最近访问列表移除" }).click();
  await a.getByRole("button", { name: "确认移除" }).click();

  await b.getByRole("button", { name: "编辑白板标题" }).click();
  const title = b.getByRole("textbox", { name: "编辑白板标题" });
  await title.fill("远端改名");
  await title.press("Enter");
  await expect(b.getByRole("button", { name: "编辑白板标题" })).toHaveText(
    "远端改名",
  );
  await waitForAck(wire, lastWrite(wire.sent));
  await b.getByRole("link", { name: "返回入口页" }).click();
  await a.reload();
  for (const page of [a, b]) {
    const remaining = page.getByRole("listitem").getByRole("link");
    await expect(remaining).toHaveCount(1);
    await expect(remaining).toHaveAttribute("href", roomA);
  }
});

test("removes an expired visit and creates a new board from the error page", async ({
  page,
}) => {
  const id = randomUUID();
  await page.goto("/");
  await page.evaluate((roomId) => {
    localStorage.setItem(
      "tietie.recent-rooms",
      JSON.stringify([{ roomId, title: "已归档", visitedAt: Date.now() }]),
    );
  }, id);
  await page.goto("/r/" + id);
  await expect(page.getByRole("heading")).toHaveText("白板不存在或已过期");
  await page.getByRole("button", { name: "从最近访问列表移除" }).click();
  await expect(
    page.getByRole("button", { name: "从最近访问列表移除" }),
  ).toHaveCount(0);
  await page.getByRole("link", { name: "返回入口页" }).click();
  await expect(page.getByRole("listitem")).toHaveCount(0);
  await page.goto("/r/" + id);
  await page.getByRole("button", { name: "新建白板" }).click();
  await expect(stage(page)).toBeVisible();
  expect(new URL(page.url()).pathname).not.toBe("/r/" + id);
});

test("keeps recent visits during navigation with local storage disabled", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "localStorage", {
      get: () => {
        throw new DOMException("Storage disabled", "SecurityError");
      },
    });
  });
  const issues = await watchBrowser(page);
  const room = await createBoard(page);
  await page.getByRole("link", { name: "返回入口页" }).click();
  const visited = page.getByRole("listitem").getByRole("link");
  await expect(visited).toHaveAttribute("href", room);
  await visited.click();
  await expect(stage(page)).toBeVisible();
  expect(issues).toEqual({ csp: [], errors: [] });
});

composeOnlyTest(
  "shows disabled cleanup on the homepage when TTL is zero",
  async ({ browser }) => {
    composeOnlyTest.setTimeout(180_000);
    await withCompose(
      async ({ origin }) => {
        await withGuest(browser, origin, async (page) => {
          const config = page.waitForResponse("**/api/config");
          await page.goto("/");
          const response = await config;
          expect(await response.json()).toMatchObject({ roomIdleTtlDays: 0 });
          const message = page.getByText(/已关闭闲置白板自动清理/);
          await page.getByRole("button", { name: "保存期限" }).click();
          await expect(message).toBeVisible();
          await page.keyboard.press("Escape");
          await page.getByRole("button", { name: "新建白板" }).click();
          await expect(stage(page)).toBeVisible();
          await expect(message).toHaveCount(0);
        });
      },
      { idleTtlDays: 0 },
    );
  },
);

test("keeps changes to different fields made from two open organizers", async ({
  page,
  context,
}) => {
  await createBoard(page);
  await page.getByRole("link", { name: "返回入口页" }).click();
  const other = await context.newPage();
  await other.goto("/");
  for (const tab of [page, other])
    await tab.getByRole("button", { name: /整理白板/ }).click();
  await other.getByRole("button", { name: "已完成", exact: true }).click();
  await other.getByRole("button", { name: "保存", exact: true }).click();
  await expect(other.getByRole("dialog")).toBeHidden();
  await page.getByLabel("用途", { exact: true }).fill("旅行");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await page.reload();
  await page.getByRole("button", { name: /整理白板/ }).click();
  await expect(page.getByLabel("用途", { exact: true })).toHaveValue("旅行");
  await expect(
    page.getByRole("button", { name: "已完成", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
});
