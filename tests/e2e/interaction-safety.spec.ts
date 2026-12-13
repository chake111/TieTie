import type { Page } from "@playwright/test";
import {
  addNote,
  arrows,
  createBoard,
  expect,
  notes,
  openBoard,
  test,
  withGuest,
} from "./helpers/board";

const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
const selected = (page: Page) => page.locator(".sticky-note.is-selected");
const notePositions = (page: Page) =>
  notes(page).evaluateAll((items) => items.map((item) => item.style.transform));

test("cancelling a tool preserves a nonempty draft until explicit discard or publish", async ({
  page,
  browser,
  baseURL,
}) => {
  const room = await createBoard(page);
  await withGuest(browser, baseURL, async (peer) => {
    await openBoard(peer, room);
    const draft = page.getByRole("textbox", { name: "批注草稿" });
    await page.keyboard.press("c");
    await page.mouse.click(350, 310);
    await draft.fill("周五下午见");
    await button(page, "便签").click();
    await page.keyboard.press("Escape");
    await expect(button(page, "选择")).toHaveAttribute("aria-pressed", "true");
    await expect(draft).toHaveValue("周五下午见");
    await expect(peer.locator(".canvas-comment")).toHaveCount(0);
    await draft.click();
    await draft.press("Control+Enter");
    await expect(peer.locator(".comment-body")).toHaveText("周五下午见");
    await page.keyboard.press("Control+z");
    await expect(peer.locator(".comment-body")).toHaveCount(0);
    await page.keyboard.press("Control+y");
    await expect(peer.locator(".comment-body")).toHaveText("周五下午见");
    await page.keyboard.press("c");
    await page.mouse.click(740, 320);
    await draft.fill("取消这条");
    await draft.press("Escape");
    await expect(draft).toHaveCount(0);
    await expect(page.locator(".canvas-comment")).toHaveCount(1);
  });
});

test("reactions keep the previous note safe with and without a surviving button", async ({
  page,
  browser,
  baseURL,
}) => {
  const room = await createBoard(page);
  const a = await addNote(page, 340, 220, "甲");
  const b = await addNote(page, 740, 220, "乙");
  await withGuest(browser, baseURL, async (peer) => {
    await openBoard(peer, room);
    await notes(peer).last().click();
    await button(peer, "贴表情回应").click();
    await button(peer, "回应 🔥").click();
    const pill = b.getByRole("button", { name: "回应 🔥" });
    // Another visitor can remove the control that currently owns keyboard focus.
    await a.click();
    await pill.focus();
    await expect(pill).toBeFocused();
    await button(peer, "回应 🔥").click();
    await expect(pill).toHaveCount(0);
    await page.keyboard.press("Backspace");
    await page.keyboard.press("Control+d");
    await expect(a).toContainText("甲");
    await expect(notes(page)).toHaveCount(2);
    await notes(peer).last().click();
    await button(peer, "贴表情回应").click();
    await button(peer, "回应 🔥").click();
    await a.click();
    await pill.click();
    await expect(pill).toHaveText("🔥2");
    await expect(selected(page)).toHaveCount(0);
    await page.keyboard.press("Backspace");
    await expect(notes(page)).toHaveCount(2);
    await button(peer, "回应 🔥").click();
    await expect(pill).toHaveText("🔥1");
    await a.click();
    await pill.click();
    await expect(pill).toHaveCount(0);
    await page.keyboard.press("Backspace");
    await expect(a).toContainText("甲");
    await expect(notes(page)).toHaveCount(2);
    await expect(notes(peer)).toHaveCount(2);
  });
});

test("leaving title edit restores the button without deleting a previously selected note", async ({
  page,
}) => {
  await createBoard(page);
  const note = await addNote(page, 380, 260, "保留原文");
  const title = button(page, "编辑白板标题");
  const input = page.getByRole("textbox", { name: "编辑白板标题" });
  for (const key of ["Enter", "Escape"]) {
    await note.click();
    await title.click();
    await input.fill("工作坊");
    await input.press(key);
    await expect(title).toBeFocused();
    await expect(selected(page)).toHaveCount(0);
    await page.keyboard.press("Backspace");
    await page.keyboard.press("Delete");
    await expect(note).toContainText("保留原文");
  }
  await title.click();
  await note.click();
  await expect(title).not.toBeFocused();
  await page.keyboard.press("Delete");
  await expect(notes(page)).toHaveCount(0);
  await page.keyboard.press("Control+z");
  await expect(notes(page)).toHaveCount(1);
});

test("overlays isolate duplicate and history shortcuts and manual invite restores focus", async ({
  page,
}) => {
  await page.addInitScript(() =>
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async () => {
          throw new DOMException("Blocked", "NotAllowedError");
        },
      },
    }),
  );
  await createBoard(page);
  const note = await addNote(page, 380, 260, "保留原文");
  const invite = button(page, "邀请协作");
  const manual = page.locator("#invite-url");
  const protect = async () => {
    for (const key of [
      "Control+d",
      "Control+z",
      "Control+y",
      "Delete",
      "Backspace",
    ]) {
      await page.keyboard.press(key);
      await expect(notes(page)).toHaveCount(1);
      await expect(note).toContainText("保留原文");
    }
  };
  await page.locator(".quick-action-bar .panel-name").click();
  await page.keyboard.press("Backspace");
  await expect(note).toContainText("保留原文");
  await button(page, "修改访客昵称").click();
  await page.locator(".nickname-form").click({ position: { x: 8, y: 9 } });
  await expect(page.getByRole("textbox", { name: "访客昵称" })).toBeFocused();
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Escape");
  await expect(note).toContainText("保留原文");
  const react = button(page, "贴表情回应");
  await react.click();
  await protect();
  await expect(page.locator(".reaction-picker")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(react).toBeFocused();
  for (const close of ["click", "Escape"]) {
    await note.click();
    await invite.click();
    await expect(manual).toBeFocused();
    expect(
      await manual.evaluate(
        (el: HTMLInputElement) =>
          el.selectionStart === 0 && el.selectionEnd === el.value.length,
      ),
    ).toBe(true);
    await page.locator(".invite-link label").click();
    await page.locator(".invite-link small").click();
    await expect(manual).toBeFocused();
    await protect();
    if (close === "click") await page.locator(".invite-link button").click();
    else await page.keyboard.press("Escape");
    await expect(manual).toHaveCount(0);
    await expect(invite).toBeFocused();
    await protect();
  }
  await note.click();
  await page.keyboard.press("Control+d");
  await expect(notes(page)).toHaveCount(2);
  await page.keyboard.press("Control+z");
  await expect(notes(page)).toHaveCount(1);
});

test("link source is independent of selection and mouse tool activation allows space panning", async ({
  page,
  browser,
  baseURL,
}) => {
  const room = await createBoard(page);
  const a = await addNote(page, 340, 220, "甲");
  const b = await addNote(page, 740, 220, "乙");
  await withGuest(browser, baseURL, async (peer) => {
    await openBoard(peer, room);
    await page.keyboard.press("l");
    await a.click();
    await expect(a).toHaveClass(/is-link-source/);
    await expect(selected(page)).toHaveCount(0);
    await page.keyboard.press("Control+d");
    await page.keyboard.press("Delete");
    await expect(notes(page)).toHaveCount(2);
    await b.click();
    await expect(arrows(peer)).toHaveCount(1);
    await expect(notes(peer)).toHaveCount(2);
    await page.keyboard.press("Control+a");
    const before = await notePositions(page);
    const select = button(page, "选择");
    await select.click();
    await expect(selected(page)).toHaveCount(2);
    await page.keyboard.down("Space");
    await page.mouse.move(380, 270);
    await page.mouse.down();
    await page.mouse.move(505, 337, { steps: 5 });
    await page.mouse.up();
    await page.keyboard.up("Space");
    await expect
      .poll(() =>
        page.locator(".canvas-world").evaluate((el) => el.style.transform),
      )
      .toContain("translate(125px, 67px)");
    expect(await notePositions(page)).toEqual(before);
    expect(await notePositions(peer)).toEqual(before);
    await select.focus();
    await select.press("Space");
    await expect(select).toBeFocused();
  });
});

test("Space on a focused button either activates it or pans the canvas during a drag", async ({
  page,
}) => {
  await createBoard(page);
  const note = await addNote(page, 350, 230, "保留位置");
  const world = page.locator(".canvas-world");
  const position = await notePositions(page);
  const pink = button(page, "樱花粉");
  await pink.focus();
  await page.keyboard.press("Space");
  await expect(pink).toHaveAttribute("aria-pressed", "true");
  await expect(pink).toBeFocused();
  const fit = page.locator(".zoom-buttons button").nth(1);
  for (const focus of [
    pink,
    fit,
    button(page, "放大"),
    button(page, "选择"),
    button(page, "删除"),
  ]) {
    if (focus === fit || focus === pink) await focus.click();
    else await focus.focus();
    await expect(focus).toBeFocused();
    const before = await world.evaluate((el) => el.style.transform);
    const box = await note.boundingBox();
    if (!box) throw new Error("Missing note");
    await page.keyboard.down("Space");
    await page.mouse.move(box.x + 30, box.y + 30);
    await page.mouse.down();
    await page.mouse.move(box.x + 72, box.y + 58, { steps: 4 });
    await page.mouse.up();
    await page.keyboard.up("Space");
    await expect
      .poll(() => world.evaluate((el) => el.style.transform))
      .not.toBe(before);
    await expect(fit).toHaveText("100%");
    expect(await notePositions(page)).toEqual(position);
  }
});
