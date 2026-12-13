import type { Locator } from "@playwright/test";
import {
  addNote,
  createBoard,
  editor,
  expect,
  notes,
  openBoard,
  stage,
  test,
  watchBrowser,
  withGuest,
} from "./helpers/board";

async function box(node: Locator) {
  const rect = await node.boundingBox();
  if (!rect) throw new Error("Expected a visible board item");
  return rect;
}

test("keeps the property panel docked clear of the selection through dragging, resizing and zooming", async ({
  page,
}) => {
  const issues = await watchBrowser(page);
  await createBoard(page);
  const note = await addNote(page, 540, 260);
  const bar = page.getByRole("toolbar", { name: "便签操作" });
  const initial = await box(bar);
  async function checkDock() {
    const target = await box(note);
    const current = await box(bar);
    expect(current.x).toBeCloseTo(16, 0);
    expect(current.x + current.width).toBeLessThan(target.x);
    expect(current.y).toBeCloseTo(initial.y, 0);
    expect(current.width).toBeCloseTo(initial.width, 1);
  }
  await checkDock();
  for (const handle of [
    note,
    note.getByRole("button", { name: "缩放便签右下角" }),
  ]) {
    const b = await box(handle);
    const x = b.x + b.width / 2;
    const y = b.y + b.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 60, y + 20, { steps: 4 });
    await expect(bar).toBeHidden();
    await page.mouse.up();
    await checkDock();
  }
  await page.getByRole("button", { name: "放大", exact: true }).click();
  await checkDock();
  await page.keyboard.press("Escape");
  await expect(bar).toBeHidden();
  expect(issues).toEqual({ csp: [], errors: [] });
});

test("avoids a top-left note, stays on screen and leaves the new zone grip usable", async ({
  page,
}) => {
  await createBoard(page);
  const note = await addNote(page, 112, 110);
  const bar = page.getByRole("toolbar", { name: "便签操作" });
  const target = await box(note);
  const below = await box(bar);
  expect(
    Math.max(
      below.y - target.y - target.height,
      below.x - target.x - target.width,
    ),
  ).toBeGreaterThanOrEqual(11);
  expect(below.x).toBeGreaterThanOrEqual(8);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect
    .poll(async () => {
      const current = await box(note);
      return (await box(bar)).y - current.y - current.height;
    })
    .toBeCloseTo(12, 0);
  await expect(bar.getByRole("button", { name: "删除" })).toBeInViewport({
    ratio: 1,
  });
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.keyboard.press("f");
  await expect(bar).toBeHidden();
  await stage(page).click({ position: { x: 30, y: 74 } });
  const zone = page.getByRole("region", { name: "背景分区" });
  const zoneBar = page.getByRole("toolbar", { name: "分区操作" });
  await expect(zoneBar).toBeVisible();
  const grip = await box(zone.getByRole("button", { name: "分区标题" }));
  const before = await box(zone);
  await page.mouse.move(grip.x + 14, grip.y + 15);
  await page.mouse.down();
  await page.mouse.move(grip.x + 64, grip.y + 45, { steps: 4 });
  await expect(zoneBar).toBeHidden();
  await page.mouse.up();
  await expect(zoneBar).toBeVisible();
  expect((await box(zone)).x).toBe(before.x + 50);
});

test("creates a colored note in one undo step and leaves hints out of the content", async ({
  page,
}) => {
  await createBoard(page);
  await page.getByRole("button", { name: "便签", exact: true }).click();
  const palette = page.getByRole("toolbar", { name: "便签颜色" });
  await palette.getByRole("button", { name: "晴空蓝" }).click();
  await stage(page).click({ position: { x: 540, y: 220 } });
  const note = page.getByRole("article", { name: "便签" });
  await expect(palette).toBeHidden();
  await expect(note).toHaveClass(/tone-card-blue/);
  const firstEditor = page.getByRole("textbox", { name: "编辑便签" });
  await expect(firstEditor).toBeFocused();
  await expect(firstEditor).toBeEmpty();
  await firstEditor.blur();
  const body = note.locator(".note-text");
  await expect(body).toBeEmpty();
  await expect(body).toHaveCSS("content", /双击/, { pseudo: "before" });
  await page.getByRole("button", { name: "撤销", exact: true }).click();
  await expect(note).toHaveCount(0);
  await page.getByRole("button", { name: "重做", exact: true }).click();
  await expect(note).toHaveClass(/tone-card-blue/);
  await note.dblclick();
  const editor = page.getByRole("textbox", { name: "编辑便签" });
  await expect(editor).toBeEmpty();
  await editor.fill("09:00");
  await editor.press("Escape");
  await expect(body).toHaveText("09:00");
  await expect(body).toHaveCSS("content", "none", { pseudo: "before" });
});

test("keeps wrapped reactions clear of a shape and its flipped toolbar", async ({
  page,
}) => {
  const issues = await watchBrowser(page);
  await createBoard(page);
  await page.getByRole("button", { name: "基础图形" }).click();
  await page.getByRole("button", { name: "圆形", exact: true }).click();
  await stage(page).click({ position: { x: 140, y: 85 } });
  const shape = page.getByRole("article", { name: "圆形" });
  const bar = page.getByRole("toolbar", { name: "图形操作" });
  const smile = bar.getByRole("button", { name: "贴表情回应" });
  const picker = bar.getByRole("group", { name: "表情回应" });
  for (const emoji of ["🔥", "❤️", "👍", "💀", "😂"]) {
    await smile.click();
    await picker.getByRole("button", { name: "回应 " + emoji }).click();
    await expect(picker).toBeHidden();
  }
  const pills = shape.getByRole("group", { name: "表情回应" });
  await expect(pills.getByRole("button")).toHaveCount(5);
  const reactions = await box(pills);
  const object = await box(shape);
  expect(reactions.y).toBeGreaterThan(object.y + object.height - 14);
  expect((await box(bar)).y).toBeGreaterThan(reactions.y + reactions.height);
  await shape.click();
  await smile.click();
  await expect(picker).toBeInViewport({ ratio: 1 });
  expect((await box(picker)).y).toBeGreaterThan(reactions.y + reactions.height);
  await page.keyboard.press("Escape");
  await expect(picker).toBeHidden();
  await expect(bar).toBeVisible();
  await expect(smile).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(bar).toBeHidden();
  expect(issues).toEqual({ csp: [], errors: [] });
});

test("starts typing on placement, keeps edge editors visible and preserves click coordinates", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await createBoard(page);
  const hint = page.locator(".first-note-hint");
  await expect(hint).toBeVisible();
  await page.keyboard.press("n");
  await expect(hint).toBeHidden();
  const board = stage(page);
  await board.click({ position: { x: 1275, y: 561 } });
  const note = page.getByRole("article", { name: "便签" }).first();
  const input = page.getByRole("textbox", { name: "编辑便签" });
  await expect(input).toBeFocused();
  await expect(note).toBeInViewport({ ratio: 1 });
  const zoom = await box(page.getByRole("group", { name: "视口缩放" }));
  const initial = await box(note);
  expect(initial.y + initial.height).toBeLessThan(zoom.y);
  await page.keyboard.type("plan");
  await page.keyboard.insertText(" 明天的项目迭代");
  await page.keyboard.press("End");
  await page.keyboard.press("Escape");
  await expect(note.locator(".note-text")).toHaveText("plan 明天的项目迭代");
  await expect(page.getByRole("toolbar", { name: "便签操作" })).toBeVisible();
  await expect(hint).toBeHidden();
  await page.keyboard.press("n");
  await board.click({ position: { x: 300, y: 300 } });
  await expect(input).toBeFocused();
  expect(
    await box(page.getByRole("article", { name: "便签" }).last()),
  ).toMatchObject({ x: 300, y: 300 });
  await page.keyboard.press("Escape");
  await page.keyboard.press("c");
  await board.click({ position: { x: 1280, y: 676 } });
  const draft = page.getByRole("textbox", { name: "批注草稿" });
  await expect(draft).toBeFocused();
  await draft.fill("核对时间");
  const submit = page.getByRole("button", { name: "发布批注" });
  await expect(submit).toBeInViewport({ ratio: 1 });
  const button = await box(submit);
  expect(button.y + button.height).toBeLessThan(zoom.y);
  await submit.click();
  await expect(page.getByRole("article", { name: "批注" })).toContainText(
    "核对时间",
  );
});

test("keeps the text selection and undo scope across note formatting", async ({
  page,
  browser,
  baseURL,
}) => {
  const room = await createBoard(page);
  const note = await addNote(page, 440, 230, "周五？");
  const input = editor(page);
  const bar = page.getByRole("toolbar", { name: "便签操作" });
  const size = bar.getByRole("button", { name: "大字号" });
  const color = bar.getByRole("button", { name: "樱花粉" });
  await withGuest(browser, baseURL, async (peer) => {
    await openBoard(peer, room);
    const remote = notes(peer).locator(".note-text");
    await expect(remote).toHaveText("周五？");
    await note.dblclick({ position: { x: 32, y: 26 } });
    await input.press("End");
    await input.press("Shift+ArrowLeft");
    for (const button of [size, color]) {
      await button.click();
      await expect(button).toHaveAttribute("aria-pressed", "true");
      await expect(input).toBeFocused();
      expect(await page.evaluate(() => getSelection()?.toString())).toBe("？");
    }
    await page.keyboard.press("Backspace");
    await expect(input).toHaveText("周五");
    await expect(remote).toHaveText("周五");
    await page.keyboard.press("Control+z");
    await expect(input).toHaveText("周五？");
    await page.keyboard.press("Control+z");
    await expect(color).toHaveAttribute("aria-pressed", "true");
    await expect(size).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.press("Control+y");
    await expect(input).toHaveText("周五");
    await page.keyboard.insertText("见");
    await expect(remote).toHaveText("周五见");
    await size.focus();
    await page.keyboard.press("Backspace");
    await page.keyboard.press("Delete");
    await expect(note).toHaveClass(/is-selected/);
    await expect(remote).toHaveText("周五见");
  });
});

test("clears the previous selection when switching to a creation tool", async ({
  page,
}) => {
  await createBoard(page);
  const first = await addNote(page, 380, 210, "保留");
  const second = await addNote(page, 760, 320, "同样保留");
  const noteTool = page.getByRole("button", { name: "便签", exact: true });
  for (const key of ["n", "r", "o", "l", "f", "p", "c"]) {
    await page.keyboard.press("Control+a");
    await expect(page.locator(".sticky-note.is-selected")).toHaveCount(2);
    await page.keyboard.press(key);
    await expect(page.locator(".sticky-note.is-selected")).toHaveCount(0);
    await page.keyboard.press("Backspace");
    await page.keyboard.press("Delete");
    await page.keyboard.press("Escape");
    await expect(notes(page)).toHaveCount(2);
  }
  await first.click();
  await noteTool.click();
  await expect(first).not.toHaveClass(/is-selected/);
  await page.keyboard.press("Backspace");
  await expect(notes(page)).toHaveCount(2);
  await page.mouse.click(620, 170);
  await expect(editor(page)).toBeFocused();
  await expect(notes(page)).toHaveCount(3);
  await editor(page).fill("第三张");
  await page.keyboard.press("Escape");
  await second.click();
  await page.keyboard.press("Delete");
  await expect(notes(page)).toHaveCount(2);
  await expect(first).toContainText("保留");
  await page.keyboard.press("Control+z");
  await expect(notes(page)).toHaveCount(3);
});
