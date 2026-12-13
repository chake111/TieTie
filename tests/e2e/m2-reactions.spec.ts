import type { Locator, Page } from "@playwright/test";
import {
  addNote,
  arrows,
  createBoard,
  expect,
  notes,
  openBoard,
  stage,
  test,
  watchBrowser,
  withGuest,
} from "./helpers/board";

const quick = (page: Page) => page.getByRole("toolbar", { name: "便签操作" });
async function sendFire(page: Page) {
  await quick(page).getByRole("button", { name: "贴表情回应" }).click();
  await fire(quick(page)).click();
}
const fire = (surface: Locator) =>
  surface.getByRole("button", { name: "回应 🔥" });
const strokes = (page: Page) => page.locator("[data-stroke]");

async function box(node: Locator) {
  const result = await node.boundingBox();
  if (!result) throw new Error("Expected visible board position");
  return result;
}

async function drag(page: Page, x: number, y: number, dx: number, dy: number) {
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 7 });
  await page.mouse.up();
}

async function pathPoint(path: Locator, fraction: number) {
  return path.evaluate((node, fraction) => {
    if (!(node instanceof SVGPathElement))
      throw new Error("Expected an SVG path");
    const matrix = node.getScreenCTM();
    if (!matrix) throw new Error("Expected a screen transform");
    const { x, y } = node
      .getPointAtLength(node.getTotalLength() * fraction)
      .matrixTransform(matrix);
    return { x, y };
  }, fraction);
}

test("merges concurrent votes and keeps them outside personal canvas undo", async ({
  page: a,
  browser,
  baseURL,
}) => {
  const issues = await watchBrowser(a);
  const room = await createBoard(a);
  const left = await addNote(a, 230, 215, "表情计数");
  await quick(a).getByRole("button", { name: "薄荷绿" }).click();
  await withGuest(browser, baseURL, async (b) => {
    await openBoard(b, room);
    const remote = notes(b).first();
    await remote.click({ position: { x: 25, y: 25 } });
    await Promise.all([sendFire(a), sendFire(b)]);
    await expect(fire(left)).toHaveText("🔥2");
    await expect(fire(remote)).toHaveText("🔥2");
    await expect(a.locator(".reaction-burst").first()).toBeVisible();
    await a.keyboard.press("Control+z");
    await expect(left).toHaveClass(/tone-card-yellow/);
    await expect(fire(remote)).toHaveText("🔥2");
    await fire(left).click();
    await expect(fire(remote)).toHaveText("🔥1");
    await expect(fire(left)).toHaveAttribute("aria-pressed", "false");
    await fire(remote).click();
    await expect(fire(left)).toHaveCount(0);
    await expect(fire(remote)).toHaveCount(0);
    await expect(a.locator(".reaction-burst")).toHaveCount(0, {
      timeout: 2200,
    });
  });
  expect(issues).toEqual({ csp: [], errors: [] });
});

test("copies selected notes, ink and only their internal link without copying reactions", async ({
  page: a,
  browser,
  baseURL,
}) => {
  const room = await createBoard(a);
  const canvas = await box(stage(a));
  await a.keyboard.press("f");
  await stage(a).click({ position: { x: 90, y: 110 } });
  const zone = a.getByRole("region", { name: "背景分区" });
  const zoneAt = await box(zone);
  await addNote(a, 125, 220, "左侧");
  await sendFire(a);
  await addNote(a, 328, 220, "右侧");
  const originalLeft = notes(a).filter({ hasText: "左侧" }).first();
  const originalRight = notes(a).filter({ hasText: "右侧" }).first();
  await a.keyboard.press("o");
  await stage(a).click({ position: { x: 680, y: 220 } });
  const external = a.getByRole("article", { name: "圆形" });
  const externalAt = await box(external);
  await a.keyboard.press("l");
  await originalLeft.click({ position: { x: 24, y: 25 } });
  await originalRight.click({ position: { x: 24, y: 25 } });
  await a.keyboard.press("l");
  await originalRight.click({ position: { x: 24, y: 25 } });
  await external.click();
  await expect(arrows(a)).toHaveCount(2);

  await a.keyboard.press("p");
  await drag(a, canvas.x + 165, canvas.y + 475, 145, 22);
  await a.keyboard.press("Escape");
  await expect(strokes(a)).toHaveCount(1);
  await a.getByRole("button", { name: "修改访客昵称" }).click();
  await a.getByRole("textbox", { name: "访客昵称" }).fill("复制者");
  await a.getByRole("button", { name: "保存昵称" }).click();

  await withGuest(browser, baseURL, async (b) => {
    await openBoard(b, room);
    await expect(fire(notes(b).first())).toHaveText("🔥1");
    await drag(a, canvas.x + 105, canvas.y + 175, 425, 345);
    await expect(a.locator(".layer-elements .is-selected")).toHaveCount(2);
    await expect(
      strokes(a).filter({ has: a.locator("path.stroke-selection") }),
    ).toHaveCount(1);
    const from = await box(originalLeft);
    await drag(a, from.x + 20, from.y + 25, 36, 31);
    const leftAfter = await box(originalLeft);
    const rightAfter = await box(originalRight);
    const inkAfter = await pathPoint(
      strokes(a).first().locator("[data-stroke-path]"),
      0.5,
    );
    await a.keyboard.press("Control+d");
    await expect(notes(b)).toHaveCount(4);
    await expect(strokes(b)).toHaveCount(2);
    await expect(arrows(b)).toHaveCount(3);
    const leftCopy = notes(b).filter({ hasText: "左侧" }).last();
    const rightCopy = notes(b).filter({ hasText: "右侧" }).last();
    await expect(leftCopy.locator(".note-author")).toHaveText("复制者");
    await expect(rightCopy.locator(".note-author")).toHaveText("复制者");
    await expect(fire(leftCopy)).toHaveCount(0);
    expect((await box(leftCopy)).x).toBe(leftAfter.x + 24);
    expect((await box(rightCopy)).y).toBe(rightAfter.y + 24);
    const selectedStroke = strokes(a).filter({
      has: a.locator("path.stroke-selection"),
    });
    const copyInk = await pathPoint(
      selectedStroke.locator("[data-stroke-path]"),
      0.5,
    );
    expect(copyInk.x).toBeCloseTo(inkAfter.x + 24);
    expect(copyInk.y).toBeCloseTo(inkAfter.y + 24);

    await originalLeft.click({ position: { x: 12, y: 12 } });
    const panel = await box(quick(a));
    expect(panel.x).toBeGreaterThan(rightAfter.x + rightAfter.width);
    await originalRight.click({
      position: { x: 12, y: 12 },
      modifiers: ["Shift"],
    });
    await a.keyboard.down("Shift");
    await a.mouse.click(inkAfter.x, inkAfter.y);
    await a.keyboard.up("Shift");
    await a.keyboard.press("Delete");
    await expect(notes(b)).toHaveCount(2);
    await expect(strokes(b)).toHaveCount(1);
    await expect(arrows(b)).toHaveCount(1);
    const start = await pathPoint(arrows(b).first(), 0);
    const leftBounds = await box(leftCopy);
    const end = await pathPoint(arrows(b).first(), 1);
    const rightBounds = await box(rightCopy);
    expect(start.x).toBeCloseTo(leftBounds.x + leftBounds.width);
    expect(end.x).toBeCloseTo(rightBounds.x);
    await expect(fire(leftCopy)).toHaveCount(0);
    expect(await box(zone)).toEqual(zoneAt);
    expect(await box(external)).toEqual(externalAt);
  });
});
