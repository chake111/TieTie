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

const zones = (page: Page) => page.getByRole("region", { name: "背景分区" });
const title = (page: Page) =>
  zones(page).getByRole("button", { name: "分区标题" });

async function box(node: Locator) {
  const bounds = await node.boundingBox();
  if (!bounds) throw new Error("Expected a visible position");
  return bounds;
}

async function drag(page: Page, x: number, y: number, dx: number, dy: number) {
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 5 });
  await page.mouse.up();
}

test("keeps zone backgrounds below notes and arrows and lets the interior pan the viewport", async ({
  page: a,
  browser,
  baseURL,
}) => {
  const diagnostics = await watchBrowser(a);
  const room = await createBoard(a);
  await a.keyboard.press("f");
  await stage(a).click({ position: { x: 145, y: 140 } });
  await expect(zones(a)).toHaveCount(1);
  await expect(
    a.getByRole("button", { name: "选择", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  const zone = zones(a).first();
  await expect(title(a)).toHaveText("未命名分区");
  const left = await addNote(a, 170, 255, "左侧");
  const right = await addNote(a, 390, 255, "右侧");
  await a.getByRole("button", { name: "连线", exact: true }).click();
  await left.click({ position: { x: 25, y: 25 } });
  await right.click({ position: { x: 25, y: 25 } });
  await expect(arrows(a)).toHaveCount(1);

  await withGuest(browser, baseURL, async (b) => {
    const bDiagnostics = await watchBrowser(b);
    await openBoard(b, room);
    const remoteZone = zones(b).first();
    await expect(notes(b)).toHaveCount(2);
    const initial = await box(zone);
    const remote = await box(remoteZone);
    const note = await box(left);
    await a.getByRole("button", { name: "抓手", exact: true }).click();
    await drag(a, initial.x + 75, initial.y + 80, 56, 34);
    await expect.poll(async () => (await box(zone)).x).toBe(initial.x + 56);
    expect((await box(left)).x).toBe(note.x + 56);
    expect((await box(remoteZone)).x).toBe(remote.x);

    await a.getByRole("button", { name: "选择", exact: true }).click();
    const heading = await box(title(a));
    await drag(a, heading.x + 20, heading.y + 12, 45, 15);
    await expect
      .poll(async () => (await box(remoteZone)).x)
      .toBe(remote.x + 45);
    expect((await box(left)).x).toBe(note.x + 56);
    const layerOrder = await zone.evaluate((node) => {
      const board = node.closest(".canvas-world");
      if (!board) return [];
      return [".layer-zones", ".layer-arrow-paths", ".layer-elements"].map(
        (selector) => {
          const layer = board.querySelector(selector);
          return layer ? Number(getComputedStyle(layer).zIndex) : 0;
        },
      );
    });
    expect(layerOrder).toEqual([10, 20, 30]);
    const top = await left.evaluate((node) => {
      const rect = node.getBoundingClientRect();
      return (
        document
          .elementFromPoint(rect.x + 40, rect.y + 30)
          ?.closest("article") === node
      );
    });
    expect(top).toBe(true);

    await title(a).dblclick();
    const editor = a.getByRole("textbox", { name: "编辑分区标题" });
    await editor.fill("项目讨论");
    await editor.press("Enter");
    await expect(title(b)).toHaveText("项目讨论");
    const width = (await box(remoteZone)).width;
    const corner = await box(
      zone.getByRole("button", { name: "缩放分区右上角" }),
    );
    await drag(
      a,
      corner.x + corner.width / 2,
      corner.y + corner.height / 2,
      60,
      -10,
    );
    await expect
      .poll(async () => (await box(remoteZone)).width)
      .toBe(width + 60);
    const quick = a.getByRole("toolbar", { name: "分区操作" });
    await quick.getByRole("button", { name: "浅天蓝" }).click();
    await expect(remoteZone).toHaveClass(/tone-zone-blue/);
    await quick.getByRole("button", { name: "删除" }).click();
    await expect(zones(b)).toHaveCount(0);
    await expect(notes(b)).toHaveCount(2);
    await expect(arrows(b)).toHaveCount(1);
    await a.keyboard.press("Control+z");
    await expect(zones(b)).toHaveCount(1);
    await expect(title(b)).toHaveText("项目讨论");
    expect([diagnostics, bDiagnostics]).toEqual([
      { csp: [], errors: [] },
      { csp: [], errors: [] },
    ]);
  });
});
