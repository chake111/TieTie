import type { Locator, Page } from "@playwright/test";
import {
  addNote,
  arrows,
  controlNetwork,
  createBoard,
  expect,
  lastWrite,
  notes,
  openBoard,
  test,
  waitForAck,
  watchBrowser,
  watchFrames,
  withGuest,
} from "./helpers/board";

const toolbar = (page: Page) => page.getByRole("toolbar", { name: "连线操作" });
const labelEditor = (page: Page) =>
  page.getByRole("textbox", { name: "编辑连线标签" });

function note(page: Page, text: string) {
  return notes(page).filter({ hasText: text });
}

async function link(page: Page, from: string, to: string) {
  await page.keyboard.press("l");
  await note(page, from).click({ position: { x: 32, y: 30 } });
  await note(page, to).click({ position: { x: 32, y: 30 } });
}

async function setLabel(page: Page, text: string) {
  await toolbar(page).getByRole("button", { name: "编辑标签" }).click();
  await labelEditor(page).fill(text);
  await labelEditor(page).press("Enter");
}

async function box(node: Locator) {
  const result = await node.boundingBox();
  if (!result) throw new Error("Expected a visible board object");
  return result;
}

test("offsets opposite links and atomically deletes and restores concurrent duplicates", async ({
  page: a,
  browser,
  baseURL,
}) => {
  const errors = await watchBrowser(a);
  const aNet = await controlNetwork(a);
  const aWire = watchFrames(a);
  const room = await createBoard(a);
  await addNote(a, 220, 235, "起点");
  await addNote(a, 640, 235, "终点");
  await link(a, "起点", "终点");
  await expect(arrows(a)).toHaveCount(1);
  await a.keyboard.press("Escape");
  const hit = await arrows(a)
    .first()
    .evaluate((node) => {
      if (!(node instanceof SVGPathElement))
        throw new Error("Expected an SVG path");
      const point = node.getPointAtLength(node.getTotalLength() / 2);
      const screen = node.getScreenCTM();
      if (!screen) throw new Error("Expected an SVG screen transform");
      const { x, y } = point.matrixTransform(screen);
      return { x, y };
    });
  await a.mouse.click(hit.x, hit.y + 5);
  await expect(toolbar(a)).toBeVisible();
  await toolbar(a).getByRole("button", { name: "虚线" }).click();
  await toolbar(a).getByRole("button", { name: "珊瑚橙" }).click();
  await setLabel(a, "去程");

  await withGuest(browser, baseURL, async (b) => {
    const bErrors = await watchBrowser(b);
    const bNet = await controlNetwork(b);
    const bWire = watchFrames(b);
    await openBoard(b, room);
    await expect(arrows(b)).toHaveCount(1);
    await expect(arrows(b).first()).toHaveAttribute("stroke-dasharray", "7 5");
    await expect(arrows(b).first()).toHaveAttribute("stroke", "#F97316");
    await expect(b.getByRole("button", { name: "去程" })).toBeVisible();

    await link(a, "起点", "起点");
    await expect(arrows(a)).toHaveCount(1);
    await a.keyboard.press("Escape");
    await link(a, "起点", "终点");
    await expect(arrows(a)).toHaveCount(1);
    await a.keyboard.press("Escape");

    await Promise.all([aNet.disconnect(), bNet.disconnect()]);
    await Promise.all([link(a, "终点", "起点"), link(b, "终点", "起点")]);
    await expect(arrows(a)).toHaveCount(2);
    await expect(arrows(b)).toHaveCount(2);
    await setLabel(a, "回程");
    const reconnect = async (
      network: Awaited<ReturnType<typeof controlNetwork>>,
      wire: ReturnType<typeof watchFrames>,
    ) => {
      const from = { sent: wire.sent.length, acks: wire.acks.length };
      await network.reconnect();
      await expect
        .poll(() => lastWrite(wire.sent.slice(from.sent)), { timeout: 12_000 })
        .toBeGreaterThan(1);
      await waitForAck(wire, lastWrite(wire.sent.slice(from.sent)), from.acks);
    };
    await Promise.all([reconnect(aNet, aWire), reconnect(bNet, bWire)]);
    for (const page of [a, b]) {
      await expect(arrows(page)).toHaveCount(2);
      await expect(page.getByRole("button", { name: "回程" })).toBeVisible();
    }
    const midpoints = await arrows(b).evaluateAll((paths) =>
      paths.flatMap((path) =>
        path instanceof SVGPathElement
          ? [path.getPointAtLength(path.getTotalLength() / 2).y]
          : [],
      ),
    );
    expect(Math.abs(midpoints[0]! - midpoints[1]!)).toBeGreaterThanOrEqual(24);
    const label = a.getByRole("button", { name: "回程" });
    await label.click();
    await toolbar(a).getByRole("button", { name: "删除" }).click();
    await expect(arrows(b)).toHaveCount(1);
    await expect(b.getByRole("button", { name: "回程" })).toHaveCount(0);
    await a.keyboard.press("Control+z");
    await expect(arrows(b)).toHaveCount(2);
    await expect(b.getByRole("button", { name: "回程" })).toBeVisible();

    const origin = await box(note(a, "起点"));
    const target = await box(note(a, "终点"));
    const anchor = label.locator("..");
    const previous = await anchor.getAttribute("style");
    await a.mouse.move(target.x + 34, target.y + 34);
    await a.mouse.down();
    await a.mouse.move(target.x + 34, target.y + 80);
    await expect(anchor).not.toHaveAttribute("style", previous ?? "");
    await a.mouse.move(origin.x + 34, origin.y + 34);
    await a.mouse.up();
    await expect
      .poll(() =>
        arrows(a).evaluateAll((paths) =>
          paths.map((path) => path.getAttribute("d")),
        ),
      )
      .toEqual(["", ""]);
    await expect(arrows(b).first()).toHaveAttribute("d", "");
    expect([errors, bErrors]).toEqual([
      { csp: [], errors: [] },
      { csp: [], errors: [] },
    ]);
  });
});
