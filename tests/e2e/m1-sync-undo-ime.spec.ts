import type { Locator } from "@playwright/test";
import { FrameType } from "../../packages/shared/src/protocol";
import {
  addNote,
  arrows,
  controlNetwork,
  createBoard,
  editor,
  expect,
  notes,
  noteText,
  revealNoteStart,
  openBoard,
  test,
  watchBrowser,
  watchFrames,
  withGuest,
} from "./helpers/board";

async function edit(note: Locator): Promise<void> {
  await revealNoteStart(note);
  await note.dblclick({ position: { x: 28, y: 28 } });
}

test("merges concurrent text and undoes only the local text session and canvas actions", async ({
  page: a,
  browser,
  baseURL,
}) => {
  const aErrors = await watchBrowser(a);
  const room = await createBoard(a);
  const a1 = await addNote(a, 320, 210, "ABC");
  const a2 = await addNote(a, 570, 210, "N2");
  await addNote(a, 320, 460, "N4");
  await a.getByRole("button", { name: "连线", exact: true }).click();
  await a1.click({ position: { x: 22, y: 22 } });
  await a2.click({ position: { x: 22, y: 22 } });
  await expect(arrows(a)).toHaveCount(1);

  await withGuest(browser, baseURL, async (b) => {
    const bErrors = await watchBrowser(b);
    await openBoard(b, room);
    await expect(notes(b)).toHaveCount(3);
    const b1 = notes(b).filter({ hasText: "ABC" });
    await Promise.all([edit(a1), edit(b1)]);
    await Promise.all([editor(a).press("Home"), editor(b).press("End")]);
    await Promise.all([a.keyboard.insertText("1"), b.keyboard.insertText("2")]);
    await Promise.all(
      [a, b].map((page) => expect(editor(page)).toHaveText("1ABC2")),
    );
    await editor(a).press("Escape");
    await editor(b).press("Escape");
    await edit(a1);
    await a.keyboard.insertText("X");
    await expect(editor(a)).toHaveText("1ABC2X");
    await editor(a).press("Control+z");
    await expect(editor(a)).toHaveText("1ABC2");
    await editor(a).press("Control+z");
    await expect(editor(a)).toHaveText("1ABC2");
    await expect(arrows(a)).toHaveCount(1);
    await editor(a).press("Escape");

    await a1.click({ position: { x: 22, y: 22 } });
    await Promise.all([a.keyboard.press("Delete"), addNote(b, 570, 460, "N3")]);
    await expect(arrows(b)).toHaveCount(0);
    await a.keyboard.press("Control+z");
    for (const page of [a, b]) {
      await expect(notes(page).filter({ hasText: "1ABC2" })).toHaveCount(1);
      await expect(notes(page).filter({ hasText: "N3" })).toHaveCount(1);
      await expect(arrows(page)).toHaveCount(1);
    }

    const n4a = notes(a).filter({ hasText: "N4" });
    await edit(n4a);
    await expect(editor(a)).toBeFocused();
    await notes(b)
      .filter({ hasText: "N4" })
      .click({ position: { x: 22, y: 22 } });
    await b.keyboard.press("Delete");
    await expect(editor(a)).toHaveCount(0);
    await expect(n4a).toHaveCount(0);
    await expect(notes(b)).toHaveCount(3);
    expect([aErrors, bErrors]).toEqual([
      { csp: [], errors: [] },
      { csp: [], errors: [] },
    ]);
  });
});

test("deletes the intended repeated character across concurrent edits", async ({
  page: a,
  browser,
  baseURL,
}) => {
  const network = await controlNetwork(a);
  const room = await createBoard(a);
  const note = await addNote(a, 200, 210, "aa");
  await withGuest(browser, baseURL, async (b) => {
    await openBoard(b, room);
    await expect(noteText(notes(b).first())).toHaveText("aa");
    await network.disconnect();
    await expect(a.getByRole("alert")).toContainText("重新连接");

    await edit(note);
    await editor(a).press("Home");
    await editor(a).press("Delete");
    await expect(editor(a)).toHaveText("a");
    await edit(notes(b).first());
    await editor(b).press("Home");
    await editor(b).press("ArrowRight");
    await b.keyboard.insertText("X");
    await expect(editor(b)).toHaveText("aXa");

    await network.reconnect();
    for (const page of [a, b]) {
      await expect(editor(page)).toHaveText("Xa", { timeout: 12_000 });
    }
  });
});

test("skips a remotely deleted creation when alternating canvas and text undo and redo", async ({
  page: a,
  browser,
  baseURL,
}) => {
  const room = await createBoard(a);
  const original = await addNote(a, 200, 210, "原文");
  await original.click({ position: { x: 22, y: 22 } });
  const originalClass = await original.getAttribute("class");
  const swatches = a.getByRole("toolbar", { name: "便签操作" });
  await swatches.locator('button[aria-pressed="false"]').first().click();
  const recoloredClass = await original.getAttribute("class");
  expect(recoloredClass).not.toBe(originalClass);

  await edit(original);
  await editor(a).fill("修改后的正文");
  await editor(a).press("Escape");
  await addNote(a, 580, 210);
  await withGuest(browser, baseURL, async (b) => {
    await openBoard(b, room);
    await expect(notes(b)).toHaveCount(2);
    await notes(b)
      .last()
      .click({ position: { x: 22, y: 22 } });
    await b.keyboard.press("Delete");
    await expect(notes(a)).toHaveCount(1);

    await a.keyboard.press("Control+z");
    await expect(noteText(original)).toHaveText("原文");
    await original.click({ position: { x: 22, y: 22 } });
    await expect(original).toHaveAttribute("class", recoloredClass ?? "");
    await a.keyboard.press("Control+z");
    await expect(original).toHaveAttribute("class", originalClass ?? "");
    await a.keyboard.press("Control+Shift+z");
    await expect(original).toHaveAttribute("class", recoloredClass ?? "");
    await a.keyboard.press("Control+Shift+z");
    await expect(noteText(original)).toHaveText("修改后的正文");
    await expect(notes(a)).toHaveCount(1);
    await expect(notes(b)).toHaveCount(1);
  });
});

test("preserves Chromium Chinese composition through remote edits and cancels without adding undo history", async ({
  page: a,
  browser,
  baseURL,
}) => {
  const issues = await watchBrowser(a);
  const frames = watchFrames(a);
  const room = await createBoard(a);
  const prefix = "字".repeat(1_995);
  const initial = prefix + "ab";
  const a1 = await addNote(a, 200, 190, initial);
  const a2 = await addNote(a, 560, 190, "ab");
  const cdp = await a.context().newCDPSession(a);

  await withGuest(browser, baseURL, async (b) => {
    await openBoard(b, room);
    await expect(notes(b)).toHaveCount(2);
    const b1 = notes(b).first();
    const b2 = notes(b).last();
    await Promise.all([edit(a1), edit(b1)]);
    await editor(a).press("Control+End");
    await editor(b).press("Control+Home");
    await cdp.send("Input.imeSetComposition", {
      text: "zhong",
      selectionStart: 5,
      selectionEnd: 5,
    });
    await expect(editor(a)).toHaveText(initial + "zhong");
    const before = frames.received.filter(
      ({ type }) => type === FrameType.SYNC,
    ).length;
    await b.keyboard.insertText("R");
    await expect
      .poll(
        () =>
          frames.received.filter(({ type }) => type === FrameType.SYNC).length,
      )
      .toBeGreaterThan(before);
    await expect(editor(a)).toHaveText(initial + "zhong");
    await cdp.send("Input.insertText", { text: "中" });
    for (const page of [a, b]) {
      await expect(editor(page)).toHaveText("R" + initial + "中");
      await editor(page).press("Escape");
      await page.keyboard.press("Escape");
    }

    await Promise.all([edit(a2), edit(b2)]);
    await editor(a).press("Control+a");
    await editor(b).press("Home");
    await editor(b).press("ArrowRight");
    await cdp.send("Input.imeSetComposition", {
      text: "zhong",
      selectionStart: 5,
      selectionEnd: 5,
    });
    await expect(editor(a)).toHaveText("zhong");
    const cancelBefore = frames.received.filter(
      ({ type }) => type === FrameType.SYNC,
    ).length;
    await b.keyboard.insertText("X");
    await expect
      .poll(
        () =>
          frames.received.filter(({ type }) => type === FrameType.SYNC).length,
      )
      .toBeGreaterThan(cancelBefore);
    await expect(editor(a)).toHaveText("zhong");
    await cdp.send("Input.imeSetComposition", {
      text: "",
      selectionStart: 0,
      selectionEnd: 0,
    });
    await expect(editor(a)).toHaveText("aXb");
    await editor(a).press("Control+z");
    await expect(editor(a)).toHaveText("aXb");
    await expect(editor(b)).toHaveText("aXb");
    await editor(a).press("Escape");
    await editor(b).press("Escape");
    await expect(noteText(a2)).toHaveText("aXb");
    expect(issues).toEqual({ csp: [], errors: [] });
  });
});
