import type { Page } from "@playwright/test";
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

const strokes = (page: Page) => page.locator("[data-stroke]");
const orange = (page: Page) =>
  strokes(page).filter({
    has: page.locator('[data-stroke-path][stroke="#F97316"]'),
  });

async function drag(
  page: Page,
  from: { x: number; y: number },
  dx: number,
  dy: number,
) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + dx, from.y + dy, { steps: 16 });
  await page.mouse.up();
}

test("draws over the card layer and moves, copies, and deletes a mixed selection", async ({
  page: a,
  browser,
  baseURL,
}) => {
  const issues = await watchBrowser(a);
  const room = await createBoard(a);
  await addNote(a, 145, 220, "画笔旁的便签");
  const canvas = await stage(a).boundingBox();
  if (!canvas) throw new Error("Expected the drawing viewport");
  await a.keyboard.press("p");
  const palette = a.getByRole("toolbar", { name: "画笔颜色" });
  await palette.getByRole("button", { name: "珊瑚橙" }).click();
  await drag(a, { x: canvas.x + 165, y: canvas.y + 255 }, 145, 70);
  await expect(orange(a)).toHaveCount(1);
  await expect(
    a.getByRole("button", { name: "画笔", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await palette.getByRole("button", { name: "墨黑" }).click();
  await drag(a, { x: canvas.x + 460, y: canvas.y + 160 }, 75, 60);
  await expect(strokes(a)).toHaveCount(2);
  await a.mouse.move(canvas.x + 550, canvas.y + 180);
  await a.mouse.down();
  await a.mouse.move(canvas.x + 620, canvas.y + 230, { steps: 4 });
  await a.keyboard.press("Escape");
  await a.mouse.up();
  await expect(strokes(a)).toHaveCount(2);
  await expect(
    a.getByRole("button", { name: "选择", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");

  const above = await a.evaluate(({ x, y }) => {
    const hit = document.elementFromPoint(x + 237, y + 290);
    return Boolean(hit?.closest("[data-stroke]"));
  }, canvas);
  expect(above).toBe(true);

  await withGuest(browser, baseURL, async (b) => {
    await openBoard(b, room);
    await expect(strokes(b)).toHaveCount(2);
    const path = orange(b).locator("[data-stroke-path]");
    const originalPath = await path.getAttribute("d");
    const originalPosition = await orange(b).getAttribute("transform");
    expect(originalPath).toMatch(/ Q /);

    await drag(a, { x: canvas.x + 105, y: canvas.y + 185 }, 250, 250);
    await expect(notes(a).first()).toHaveClass(/is-selected/);
    await expect(orange(a)).toHaveClass(/is-selected/);
    const note = await notes(a).first().boundingBox();
    if (!note) throw new Error("Expected a visible note");
    await drag(a, { x: note.x + 25, y: note.y + 150 }, 34, 26);
    await expect(orange(b)).not.toHaveAttribute(
      "transform",
      originalPosition ?? "",
    );
    await expect(path).toHaveAttribute("d", originalPath ?? "");

    await a.keyboard.press("Control+d");
    await expect(strokes(b)).toHaveCount(3);
    await expect(notes(b)).toHaveCount(2);
    await expect(orange(a).and(a.locator(".is-selected"))).toHaveCount(1);
    await a.keyboard.press("Control+z");
    await expect(strokes(b)).toHaveCount(2);
    await expect(notes(b)).toHaveCount(1);
    await a.keyboard.press("Control+z");
    await expect(orange(b)).toHaveAttribute(
      "transform",
      originalPosition ?? "",
    );

    await drag(a, { x: canvas.x + 105, y: canvas.y + 185 }, 250, 250);
    await a.keyboard.press("Delete");
    await expect(orange(b)).toHaveCount(0);
    await expect(strokes(b)).toHaveCount(1);
    await expect(notes(b)).toHaveCount(0);
    await a.keyboard.press("Control+z");
    await expect(strokes(b)).toHaveCount(2);
    await expect(notes(b)).toHaveCount(1);
  });
  expect(issues).toEqual({ csp: [], errors: [] });
});
