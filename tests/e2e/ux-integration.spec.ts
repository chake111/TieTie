import {
  addNote,
  createBoard,
  controlNetwork,
  editor,
  expect,
  notes,
  openBoard,
  test,
  withGuest,
} from "./helpers/board";

test("cancels only newly placed blank notes and shares chosen fonts", async ({
  page,
  browser,
  baseURL,
}) => {
  const path = await createBoard(page);
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await page.keyboard.press("n");
  await page.locator(".cancel-placement").click();
  await expect(button("选择")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("n");
  await page.mouse.click(460, 310);
  await expect(editor(page)).toBeFocused();
  await button("手写").click();
  await editor(page).press("Escape");
  await expect(notes(page)).toHaveCount(0);
  await expect(button("撤销")).toBeDisabled();
  await withGuest(browser, baseURL, async (peer) => {
    await openBoard(peer, path);
    await page.keyboard.press("n");
    await button("手写").click();
    await page.mouse.click(530, 300);
    await expect(editor(page)).toBeFocused();
    await page.keyboard.type("A");
    await page.keyboard.press("Enter");
    await page.keyboard.type("B");
    await expect.poll(() => editor(page).textContent()).toBe("A\nB");
    await expect(peer.locator(".note-text")).toHaveClass(/typeface-hand/);
    await button("宋体").click();
    await expect(editor(page)).toBeFocused();
    await expect(peer.locator(".note-text")).toHaveClass(/typeface-serif/);
    await editor(page).press("Escape");
    await page.keyboard.press("Control+d");
    await expect(peer.locator(".typeface-serif.note-text")).toHaveCount(2);
    await page.reload();
    await expect(page.locator(".typeface-serif.note-text")).toHaveCount(2);
    await page.keyboard.press("n");
    await page.mouse.click(840, 300);
    await expect(editor(page)).toBeFocused();
    await expect(notes(peer)).toHaveCount(3);
    await notes(peer).last().dblclick();
    await editor(peer).fill("共同编辑");
    await expect(editor(page)).toHaveText("共同编辑");
    await editor(page).press("Escape");
    await expect(notes(page)).toHaveCount(3);
  });
});

test("toolbar history stays in the active text and click narrows a multiple selection", async ({
  page,
}) => {
  await createBoard(page);
  await addNote(page, 330, 265, "甲");
  await addNote(page, 760, 265, "乙");
  await notes(page).first().dblclick();
  const undo = page.getByRole("button", { name: "撤销", exact: true });
  await expect(undo).toBeDisabled();
  const rect = await undo.boundingBox();
  if (!rect) throw Error("Missing undo button");
  await page.mouse.click(rect.x + rect.width / 2, rect.y + rect.height / 2);
  await expect(editor(page)).toBeFocused();
  await expect(notes(page).last().locator(".note-text")).toHaveText("乙");
  await editor(page).fill("改名");
  await undo.click();
  await expect(editor(page)).toBeFocused();
  await expect(editor(page)).toHaveText("甲");
  await expect(notes(page).last().locator(".note-text")).toHaveText("乙");
  await page.getByRole("button", { name: "重做", exact: true }).click();
  await expect(editor(page)).toHaveText("改名");
  await page.keyboard.insertText("完成");
  await expect(editor(page)).toHaveText("改名完成");
  await editor(page).press("Escape");
  await page.keyboard.press("Control+a");
  await expect(page.locator(".sticky-note.is-selected")).toHaveCount(2);
  await notes(page).first().click();
  await expect(page.locator(".sticky-note.is-selected")).toHaveCount(1);
  await page.keyboard.press("Delete");
  await expect(notes(page)).toHaveCount(1);
  await expect(notes(page).locator(".note-text")).toHaveText("乙");
  await page.keyboard.press("Control+z");
  await page.keyboard.press("n");
  await page.mouse.click(550, 450);
  await expect(editor(page)).toBeFocused();
  await page.keyboard.type("   ");
  await page.keyboard.press("Escape");
  await expect(notes(page)).toHaveCount(2);
  await page.keyboard.press("Control+y");
  await expect(notes(page)).toHaveCount(1);
});

test("keeps long notes visible when their text shrinks during and after editing", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await createBoard(page);
  const note = await addNote(page, 510, 250, "纪要");
  const input = editor(page);
  await note.dblclick();
  await input.press("Control+End");
  await page.keyboard.insertText("季度进度复盘".repeat(60));
  await expect
    .poll(async () => (await note.boundingBox())?.y ?? 0)
    .toBeLessThan(-100);
  await page.getByRole("button", { name: "撤销", exact: true }).click();
  await expect(note).toBeInViewport({ ratio: 1 });
  await page.getByRole("button", { name: "重做", exact: true }).click();
  await expect
    .poll(async () => (await note.boundingBox())?.y ?? 0)
    .toBeLessThan(-100);
  await input.press("Escape");
  await page.keyboard.press("Control+z");
  await expect(note.locator(".note-text")).toHaveText("纪要");
  await expect(note).toBeInViewport({ ratio: 1 });
});

test("keeps the homepage within the viewport and tracks a board across long groups", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1536, height: 768 });
  await page.goto("/");
  await page.evaluate(() => {
    for (let i = 0; i < 60; i++) {
      const roomId = crypto.randomUUID();
      localStorage.setItem(
        "tietie.recent-rooms.visit." + roomId,
        JSON.stringify({
          roomId,
          title: "周报" + i,
          visitedAt: Date.now() - i * 1000,
        }),
      );
      localStorage.setItem(
        "tietie.recent-rooms.organize." + roomId,
        JSON.stringify({ group: "小组" + (i % 8), progress: "进行中" }),
      );
    }
  });
  await page.reload();
  await page.getByRole("button", { name: "下一页" }).click();
  await expect(page.locator(".library-pages")).toContainText("2 /");
  await page.getByRole("button", { name: "按进度" }).click();
  const moving = page.locator(".board-column").filter({ hasText: "进行中" });
  await expect(moving.locator(".tile-options").first()).toBeInViewport({
    ratio: 1,
  });
  const tile = moving.locator(".board-tile").nth(15);
  await tile.scrollIntoViewIfNeeded();
  await expect(moving.locator("h3")).toBeInViewport();
  const done = page.locator(".board-column").filter({ hasText: "已完成" });
  await tile.dragTo(done.locator(".drop-label"));
  await expect(done.locator(".tile-options")).toBeFocused();
  await expect(done.locator(".board-tile")).toBeInViewport({ ratio: 1 });
  await page.getByRole("button", { name: "按用途" }).click();
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth === innerWidth &&
        document.documentElement.scrollHeight === innerHeight,
    ),
  ).toBe(true);
  await page.locator("#join-room").fill("无此名称");
  await expect(page.getByText("未找到匹配的白板")).toBeVisible();
  await expect(page.locator(".board-tile")).toHaveCount(0);
});

test("losing the connection ends cancellation of a shared draft", async ({
  page,
  browser,
  baseURL,
}) => {
  const connection = await controlNetwork(page);
  const path = await createBoard(page);
  await withGuest(browser, baseURL, async (peer) => {
    await openBoard(peer, path);
    await page.keyboard.press("n");
    await page.mouse.click(540, 290);
    await expect(editor(page)).toBeFocused();
    await expect(notes(peer)).toHaveCount(1);
    await connection.disconnect();
    await expect(page.getByRole("alert")).toBeVisible();
    await notes(peer).dblclick();
    await editor(peer).fill("同事的文字");
    await editor(peer).press("Escape");
    await editor(page).press("Escape");
    await expect(notes(page)).toHaveCount(1);
    await connection.reconnect();
    await expect(notes(page).locator(".note-text")).toHaveText("同事的文字", {
      timeout: 15000,
    });
    await peer.reload();
    await expect(notes(peer).locator(".note-text")).toHaveText("同事的文字");
  });
});

test("keeps a shared note after a collaborator goes offline to type", async ({
  page,
  browser,
  baseURL,
}) => {
  const path = await createBoard(page);
  await withGuest(browser, baseURL, async (peer) => {
    const connection = await controlNetwork(peer);
    await openBoard(peer, path);
    await page.keyboard.press("n");
    await page.mouse.click(500, 290);
    await expect(editor(page)).toBeFocused();
    await notes(peer).dblclick();
    await expect(notes(page).locator(".remote-selection")).toHaveCount(1);
    await connection.disconnect();
    await expect(peer.getByRole("alert")).toBeVisible();
    await editor(peer).fill("离线填写");
    await expect(notes(page).locator(".remote-selection")).toHaveCount(0, {
      timeout: 18000,
    });
    await editor(page).press("Escape");
    await expect(notes(page)).toHaveCount(1);
    await connection.reconnect();
    await expect(notes(page).locator(".note-text")).toHaveText("离线填写", {
      timeout: 15000,
    });
    await peer.reload();
    await expect(notes(peer).locator(".note-text")).toHaveText("离线填写");
  });
});
test("leaving an editor does not pan back to an earlier comment draft", async ({
  page,
}) => {
  await createBoard(page);
  await page.keyboard.press("c");
  await page.mouse.click(420, 310);
  const draft = page.getByRole("textbox", { name: "批注草稿" });
  await draft.fill("稍后发布");
  await page.getByRole("button", { name: "选择", exact: true }).click();
  await page.mouse.move(990, 560);
  await page.mouse.down({ button: "middle" });
  await page.mouse.move(80, 560, { steps: 10 });
  await page.mouse.up({ button: "middle" });
  await expect(draft).not.toBeInViewport();
  const note = await addNote(page, 750, 305, "稍后核对");
  await expect(note).toBeInViewport({ ratio: 1 });
  await expect(draft).not.toBeInViewport();
  await expect(draft).toHaveValue("稍后发布");
});
test("exact local title wins over a bare identifier, while a full link remains explicit", async ({
  page,
}) => {
  const first = await createBoard(page);
  const second = await createBoard(page);
  const name = second.split("/").at(-1)!;
  await page.goto("/");
  await page.evaluate(
    ({ first, name }) => {
      const key = "tietie.recent-rooms.title." + first.split("/").at(-1);
      localStorage.setItem(key, name);
    },
    { first, name },
  );
  await page.reload();
  const input = page.getByRole("textbox", { name: /白板链接/ });
  await input.fill(name);
  await input.press("Enter");
  await expect.poll(() => new URL(page.url()).pathname === first).toBe(true);
  await page.goto("/");
  await input.fill(new URL(second, page.url()).href);
  await input.press("Enter");
  await expect.poll(() => new URL(page.url()).pathname === second).toBe(true);
});
