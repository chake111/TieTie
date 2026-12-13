import {
  addNote,
  createBoard,
  editor,
  expect,
  notes,
  stage,
  test,
  watchBrowser,
} from "./helpers/board";

test("shortcut popover keeps the canvas in place and dismisses on outside focus or click", async ({
  page,
}) => {
  const diagnostics = await watchBrowser(page);
  await createBoard(page);
  const help = page.getByRole("dialog", { name: "快捷键说明" });
  const trigger = page.getByRole("button", { name: "快捷键", exact: true });
  await page.keyboard.press("o");
  for (const [width, height] of [
    [1366, 768],
    [1280, 720],
    [390, 844],
  ] as const) {
    await page.setViewportSize({ width, height });
    const initial = await stage(page).boundingBox();
    const toolbar = page.locator(".bottom-toolbar");
    const initialTools = await toolbar.boundingBox();
    await trigger.click();
    await expect(help).toBeVisible();
    await expect(help.locator('[aria-current="true"]')).toContainText("圆形");
    await expect(
      toolbar.locator('[aria-label="基础图形"] .tool-key'),
    ).toHaveText("O");
    expect(await stage(page).boundingBox()).toEqual(initial);
    expect(await toolbar.boundingBox()).toEqual(initialTools);
    const popup = await help.boundingBox();
    const button = await trigger.boundingBox();
    if (!popup || !button) throw new Error("Missing shortcut popover");
    expect(popup.x).toBeGreaterThanOrEqual(0);
    expect(popup.x + popup.width).toBeLessThanOrEqual(width);
    expect(popup.y).toBeGreaterThanOrEqual(0);
    expect(popup.y + popup.height).toBeLessThanOrEqual(button.y);
    await help.getByRole("button", { name: "鼠标操作" }).click();
    await expect(help.getByText("中键平移")).toBeVisible();
    await trigger.click();
    await expect(help).toBeHidden();
  }
  await page.setViewportSize({ width: 1366, height: 768 });
  await trigger.click();
  await page.getByRole("button", { name: "缩小", exact: true }).focus();
  await expect(help).toBeHidden();
  await trigger.click();
  await help.getByRole("region").focus();
  await page.keyboard.press("Tab");
  await expect(help).toBeHidden();
  await trigger.click();
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await expect(help).toBeHidden();
  await trigger.focus();
  await trigger.press("Enter");
  await expect(help).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await trigger.click();
  await page.getByRole("button", { name: "便签", exact: true }).click();
  await expect(help).toBeHidden();
  await expect(
    page.getByRole("button", { name: "便签", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Shift+Slash");
  await expect(help).toBeVisible();
  await page.keyboard.press("Shift+/");
  await expect(help).toBeHidden();
  expect(diagnostics).toEqual({ csp: [], errors: [] });
});

test("opening shortcut help in an editor preserves text, selection and pending comments", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await createBoard(page);
  const trigger = page.getByRole("button", { name: "快捷键", exact: true });
  const help = page.locator(".shortcuts-panel");
  await trigger.click();
  await page.mouse.click(320, 480);
  await expect(help).toBeHidden();
  await page.keyboard.press("n");
  await page.mouse.click(280, 210);
  await expect(editor(page)).toBeFocused();
  await page.keyboard.type("plan?");
  await expect(help).toBeHidden();
  await page.keyboard.press("Shift+ArrowLeft");
  await trigger.click();
  await help.getByRole("button", { name: "鼠标操作" }).click();
  await expect(editor(page)).toBeFocused();
  await page.keyboard.press("Backspace");
  await expect(help).toBeHidden();
  await expect(editor(page)).toHaveText("plan");
  await trigger.click();
  await page.keyboard.press("Escape");
  await expect(help).toBeHidden();
  await expect(editor(page)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(notes(page)).toHaveClass(/is-selected/);
  await page.keyboard.press("c");
  await page.mouse.click(1090, 250);
  const draft = page.getByRole("textbox", { name: "批注草稿" });
  await draft.fill("明天见");
  await trigger.click();
  await expect(draft).toBeFocused();
  const box = await help.boundingBox();
  if (!box) throw new Error("Missing help");
  expect(box.x + box.width).toBeLessThanOrEqual((await draft.boundingBox())!.x);
  await page.keyboard.press("Control+Enter");
  await expect(help).toBeHidden();
  await expect(page.locator(".canvas-comment .comment-body")).toHaveText(
    "明天见",
  );
});

test("reading shortcuts protects multi-selection and restores space-drag after closing", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await createBoard(page);
  const first = await addNote(page, 400, 210, "出发");
  const second = await addNote(page, 1110, 340, "到达");
  const help = page.locator(".shortcuts-panel");
  const world = page.locator(".canvas-world");
  const initial = await world.getAttribute("style");
  const positions = await notes(page).evaluateAll((items) =>
    items.map((el) => el.style.transform),
  );
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Shift+Slash");
  await expect(help).toBeVisible();
  await expect(page.locator(".sticky-note.is-selected")).toHaveCount(2);
  await expect(help).toContainText("已选 2 项");
  const popup = await help.boundingBox();
  const left = await first.boundingBox();
  const right = await second.boundingBox();
  if (!left || !right || !popup) throw new Error("Missing selection");
  expect(left.x + left.width).toBeLessThanOrEqual(popup.x);
  expect(popup.x + popup.width).toBeLessThanOrEqual(right.x);
  await page.keyboard.press("n");
  await expect(help.locator('[aria-current="true"]')).toContainText("选择");
  await page.keyboard.press("Control+d");
  await page.keyboard.press("Delete");
  await expect(notes(page)).toHaveCount(2);
  await page.keyboard.press("Escape");
  await expect(world).toHaveAttribute("style", initial!);
  await expect(second).toBeInViewport();
  await first.click();
  await page.keyboard.press("Shift+Slash");
  await help.getByRole("button", { name: "关闭快捷键说明" }).click();
  await page.keyboard.down("Space");
  await page.mouse.move(450, 260);
  await page.mouse.down();
  await page.mouse.move(530, 310, { steps: 5 });
  await page.mouse.up();
  await page.keyboard.up("Space");
  await expect
    .poll(() => world.evaluate((el) => el.style.transform))
    .toContain("translate(80px, 50px)");
  expect(
    await notes(page).evaluateAll((items) =>
      items.map((el) => el.style.transform),
    ),
  ).toEqual(positions);
});

test("outside gestures dismiss help and Escape still cancels drawing, moves and marquee", async ({
  page,
}) => {
  await createBoard(page);
  const note = await addNote(page, 300, 210, "周五");
  const start = await note.boundingBox();
  const help = page.locator(".shortcuts-panel");
  const cancel = async (x: number, y: number) => {
    await page.getByRole("button", { name: "快捷键", exact: true }).click();
    await expect(help).toBeVisible();
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(630, 505, { steps: 5 });
    await page.keyboard.press("Escape");
    await page.mouse.up();
    await expect(help).toBeHidden();
  };
  await cancel(336, 250);
  expect(await note.boundingBox()).toEqual(start);
  await cancel(190, 150);
  await expect(page.locator(".is-selected")).toHaveCount(0);
  await page.keyboard.press("f");
  await cancel(190, 150);
  await expect(page.locator(".canvas-zone")).toHaveCount(0);
  await expect(page.locator(".selection-marquee")).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(help).toBeHidden();
});

test("uses one avatar on home, board and comments and keeps names after a reload", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "修改访客昵称" }).click();
  await page.getByRole("textbox", { name: "访客昵称" }).fill("山雀");
  await page.getByRole("button", { name: "保存昵称" }).click();
  const icon = page.getByRole("img", { name: "山雀" }).locator("svg");
  await expect(icon).toBeVisible();
  const face = await icon.innerHTML();
  await page.getByRole("button", { name: "新建白板" }).click();
  await expect(stage(page)).toBeVisible();
  await page.reload();
  await expect(stage(page)).toBeVisible();
  expect(await icon.innerHTML()).toEqual(face);
  await page.keyboard.press("c");
  await page.mouse.click(310, 225);
  const draft = page.getByRole("textbox", { name: "批注草稿" });
  await draft.fill("见面时间？");
  await draft.press("Control+Enter");
  await expect(page.locator(".comment-avatar svg")).toBeVisible();
  expect(await page.locator(".comment-avatar svg").innerHTML()).toEqual(face);
});
