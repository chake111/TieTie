import type { Page } from "@playwright/test";
import { decodeFrame, FrameType } from "../../packages/shared/src/protocol";
import { expect, test } from "./helpers/board";

function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  return errors;
}

async function addNote(page: Page, x: number, y: number) {
  await page.getByRole("button", { name: "便签", exact: true }).click();
  await page
    .getByRole("region", { name: "白板画布" })
    .click({ position: { x, y } });
}

test("a new room collaborates under CSP and anchors linked notes through edits and undo", async ({
  page,
  browser,
  baseURL,
}) => {
  const otherContext = await browser.newContext({ baseURL });
  const other = await otherContext.newPage();
  const errors = [watchErrors(page), watchErrors(other)];
  const writes: number[] = [];
  page.on("websocket", (socket) => {
    socket.on("framesent", ({ payload }) => {
      if (typeof payload === "string") return;
      const frame = decodeFrame(payload);
      if (frame.type === FrameType.SYNC && frame.clientSeq > 0) {
        writes.push(frame.clientSeq);
      }
    });
  });
  await Promise.all(
    [page, other].map((surface) =>
      surface.addInitScript(() => {
        window.addEventListener("securitypolicyviolation", (event) => {
          console.error(`CSP: ${event.violatedDirective}`);
        });
      }),
    ),
  );

  try {
    await page.goto("/");
    await page.getByRole("button", { name: "新建白板" }).click();
    await expect(
      page.getByRole("status").filter({ hasText: "在线" }),
    ).toBeVisible();
    await other.goto(page.url());
    await expect(
      other.getByRole("status").filter({ hasText: "在线" }),
    ).toBeVisible();

    const notes = page.getByRole("article", { name: "便签" });
    const remoteNotes = other.getByRole("article", { name: "便签" });
    await expect(notes).toHaveCount(0);
    await addNote(page, 220, 250);
    await addNote(page, 610, 250);
    await expect(notes).toHaveCount(2);
    await expect(remoteNotes).toHaveCount(2);
    const first = notes.nth(0);
    const second = notes.nth(1);
    const remoteFirst = remoteNotes.nth(0);
    const initial = await first.evaluate((note) => ({
      height: note.getBoundingClientRect().height,
      storedMinHeight: note instanceof HTMLElement ? note.style.minHeight : "",
    }));

    await first.dblclick();
    const editor = page.getByRole("textbox", { name: "编辑便签" });
    await expect(editor).toBeFocused();
    const body = Array.from(
      { length: 19 },
      (_, index) => `协作行 ${index + 1}`,
    ).join("\n");
    await editor.fill(body);
    await editor.press("Escape");
    await expect(remoteFirst).toContainText("协作行 19");
    await expect
      .poll(() => first.evaluate((note) => note.getBoundingClientRect().height))
      .toBeGreaterThan(initial.height);
    expect(
      await first.evaluate(
        (note) => note instanceof HTMLElement && note.style.minHeight,
      ),
    ).toBe(initial.storedMinHeight);
    expect(
      await remoteFirst.evaluate(
        (note) => note instanceof HTMLElement && note.style.minHeight,
      ),
    ).toBe(initial.storedMinHeight);

    await page.getByRole("button", { name: "连线", exact: true }).click();
    await first.click({ position: { x: 20, y: 20 } });
    await second.click({ position: { x: 20, y: 20 } });
    const path = page.locator("[data-arrow-path]");
    await expect(path).toHaveCount(1);
    await expect(other.locator("[data-arrow-path]")).toHaveCount(1);
    const pathBefore = await path.getAttribute("d");
    const writesBeforeDrag = writes.length;

    const source = await second.boundingBox();
    const beforeDrag = await remoteNotes.nth(1).boundingBox();
    if (!source || !beforeDrag) throw new Error("Expected both notes");
    await page.mouse.move(source.x + 25, source.y + 25);
    await page.mouse.down();
    await page.mouse.move(source.x + 95, source.y + 60, { steps: 4 });
    await expect(path).not.toHaveAttribute("d", pathBefore ?? "");
    expect((await remoteNotes.nth(1).boundingBox())?.x).toBe(beforeDrag.x);
    expect(writes).toHaveLength(writesBeforeDrag);
    await page.mouse.up();
    await expect
      .poll(async () => (await remoteNotes.nth(1).boundingBox())?.x)
      .toBeGreaterThan(beforeDrag.x);
    expect(writes).toHaveLength(writesBeforeDrag + 1);
    await page.keyboard.press("Control+z");
    await expect
      .poll(async () => (await remoteNotes.nth(1).boundingBox())?.x)
      .toBe(beforeDrag.x);
    await expect(path).toHaveAttribute("d", pathBefore ?? "");

    await second.click({ position: { x: 20, y: 20 } });
    await page.keyboard.press("Delete");
    await expect(remoteNotes).toHaveCount(1);
    await expect(other.locator("[data-arrow-path]")).toHaveCount(0);
    await page.keyboard.press("Control+z");
    await expect(remoteNotes).toHaveCount(2);
    await expect(other.locator("[data-arrow-path]")).toHaveCount(1);
    expect(errors.flat()).toEqual([]);
  } finally {
    await otherContext.close();
  }
});
