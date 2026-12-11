import type { Locator, Page } from "@playwright/test";
import {
  addNote,
  createBoard,
  expect,
  notes,
  openBoard,
  stage,
  test,
  watchBrowser,
  withGuest,
} from "./helpers/board";

const circle = (page: Page) => page.getByRole("article", { name: "圆形" });
const rect = (page: Page) => page.getByRole("article", { name: "矩形" });
const shapeEditor = (page: Page) =>
  page.getByRole("textbox", { name: "编辑图形正文" });

async function bounds(node: Locator) {
  const box = await node.boundingBox();
  if (!box) throw new Error("Expected visible shape");
  return box;
}

test("edits and resizes shapes, syncs text and appearance, and keeps personal undo", async ({
  page: a,
  browser,
  baseURL,
}) => {
  const diagnostics = await watchBrowser(a);
  const room = await createBoard(a);
  await addNote(a, 130, 400, "跨端便签");
  await a.keyboard.press("r");
  await stage(a).click({ position: { x: 200, y: 210 } });
  await expect(rect(a)).toHaveCount(1);
  await a.keyboard.press("o");
  await stage(a).click({ position: { x: 600, y: 210 } });
  await expect(circle(a)).toHaveCount(1);
  await expect(
    a.getByRole("button", { name: "选择", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await circle(a).dblclick();
  const expected = "中".repeat(197) + "😀".repeat(3);
  await shapeEditor(a).fill("中".repeat(197) + "😀".repeat(8));
  await expect(shapeEditor(a)).toHaveText(expected);
  await shapeEditor(a).press("Escape");
  await expect(
    circle(a).getByRole("img", { name: "正文有未显示内容" }),
  ).toBeVisible();
  const corners = [
    { label: "右下角", dx: 35, dy: 10 },
    { label: "左下角", dx: -22, dy: 5 },
    { label: "右上角", dx: 16, dy: -8 },
    { label: "左上角", dx: 55, dy: 7 },
  ];
  for (const { label, dx, dy } of corners) {
    const before = await bounds(circle(a));
    const handle = await bounds(
      circle(a).getByRole("button", { name: "缩放圆形" + label }),
    );
    const x = handle.x + handle.width / 2;
    const y = handle.y + handle.height / 2;
    await a.mouse.move(x, y);
    await a.mouse.down();
    await a.mouse.move(x + dx, y + dy, { steps: 4 });
    await a.mouse.up();
    const after = await bounds(circle(a));
    expect(after.width).not.toBe(before.width);
    expect(after.width).toBe(after.height);
  }
  await circle(a).dblclick();
  await expect(shapeEditor(a)).toHaveText(expected);
  await shapeEditor(a).evaluate((node) => {
    node.scrollTop = 0;
  });
  await shapeEditor(a).hover();
  await a.mouse.wheel(0, 75);
  await expect
    .poll(() => shapeEditor(a).evaluate((node) => node.scrollTop))
    .toBeGreaterThan(0);
  await expect(a.getByRole("button", { name: "自适应全览" })).toHaveText(
    "100%",
  );
  await shapeEditor(a).press("Escape");

  await withGuest(browser, baseURL, async (b) => {
    await openBoard(b, room);
    await expect(circle(b).locator(".shape-text")).toHaveText(expected);
    await expect(rect(b)).toHaveCount(1);
    await expect(notes(b)).toHaveCount(1);
    const quick = a.getByRole("toolbar", { name: "图形操作" });
    await quick.getByRole("button", { name: "晴空蓝" }).click();
    await expect(circle(b)).toHaveClass(/tone-card-blue/);
    await quick.getByRole("button", { name: "大字号" }).click();
    await expect(circle(b).locator(".shape-text")).toHaveClass(/fs-lg/);
    await a.keyboard.press("Control+z");
    await expect(circle(b).locator(".shape-text")).toHaveClass(/fs-md/);
    await expect(circle(b)).toHaveClass(/tone-card-blue/);
    await a.keyboard.press("Control+z");
    await expect(circle(b)).toHaveClass(/tone-card-white/);

    await circle(b).click();
    const origin = await bounds(circle(a));
    const x = origin.x + origin.width / 2;
    const y = origin.y + origin.height / 2;
    await a.mouse.move(x, y);
    await a.mouse.down();
    await a.mouse.move(x + 58, y + 29, { steps: 4 });
    await b
      .getByRole("toolbar", { name: "图形操作" })
      .getByRole("button", { name: "薄荷绿" })
      .click();
    await expect(circle(a)).toHaveClass(/tone-card-green/);
    expect((await bounds(circle(b))).x).toBe(origin.x);
    await a.mouse.up();
    await expect
      .poll(async () => (await bounds(circle(b))).x)
      .toBe(origin.x + 58);
    await expect(circle(b)).toHaveClass(/tone-card-green/);
    await a.keyboard.press("Control+z");
    await expect.poll(async () => (await bounds(circle(b))).x).toBe(origin.x);
    await expect(circle(a)).toHaveClass(/tone-card-green/);

    // Move from B between two local resize previews on A.
    const handle = await bounds(
      circle(a).getByRole("button", { name: "缩放圆形右下角" }),
    );
    const hx = handle.x + handle.width / 2;
    const hy = handle.y + handle.height / 2;
    await a.mouse.move(hx, hy);
    await a.mouse.down();
    await a.mouse.move(hx + 10, hy + 10, { steps: 3 });
    await b.mouse.move(x, y);
    await b.mouse.down();
    await b.mouse.move(x + 40, y + 12, { steps: 4 });
    await b.mouse.up();
    await expect
      .poll(async () => (await bounds(circle(a))).x)
      .toBe(origin.x + 40);
    await a.mouse.move(hx + 26, hy + 26, { steps: 3 });
    await a.mouse.up();
    for (const page of [a, b]) {
      await expect
        .poll(() => bounds(circle(page)))
        .toMatchObject({
          x: origin.x + 40,
          y: origin.y + 12,
          width: origin.width + 26,
          height: origin.height + 26,
        });
    }
  });
  expect(diagnostics).toEqual({ csp: [], errors: [] });
});
