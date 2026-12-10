import type { Page } from "@playwright/test";
import {
  createBoard,
  expect,
  openBoard,
  stage,
  test,
  watchBrowser,
  withGuest,
} from "./helpers/board";

const comments = (page: Page) => page.getByRole("article", { name: "批注" });
const draft = (page: Page) => page.getByRole("textbox", { name: "批注草稿" });

async function placeDraft(page: Page) {
  await page.keyboard.press("c");
  await stage(page).click({ position: { x: 230, y: 225 } });
  await expect(draft(page)).toBeFocused();
}

test("discards empty local drafts and shares plain text while each tab controls collapse", async ({
  page: a,
  browser,
  baseURL,
}) => {
  const aIssues = await watchBrowser(a);
  const room = await createBoard(a);
  const undo = a.getByRole("button", { name: "撤销", exact: true });
  await withGuest(browser, baseURL, async (b) => {
    const bIssues = await watchBrowser(b);
    await openBoard(b, room);
    await placeDraft(a);
    await expect(comments(b)).toHaveCount(0);
    await draft(a).press("Escape");
    await expect(draft(a)).toHaveCount(0);
    await expect(undo).toBeDisabled();
    await placeDraft(a);
    await draft(a).fill("   ");
    await stage(a).click({ position: { x: 660, y: 195 } });
    await expect(draft(a)).toHaveCount(0);
    await expect(undo).toBeDisabled();

    await placeDraft(a);
    const message = "@小王 测试 <img src=x onerror=ignored>";
    await draft(a).fill(message);
    await expect(comments(b)).toHaveCount(0);
    await a.getByRole("button", { name: "发布批注" }).click();
    await expect(draft(a)).toHaveCount(0);
    await expect(comments(b).locator(".comment-body")).toHaveText(message);
    await expect(comments(b).locator(".comment-mention")).toHaveText("@小王");
    await expect(comments(b).locator("img")).toHaveCount(0);
    await expect(undo).toBeEnabled();
    await expect(
      a.getByRole("button", { name: "选择", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");

    await a.getByRole("button", { name: "折叠批注" }).click();
    await expect(a.getByRole("button", { name: "展开批注" })).toBeVisible();
    await expect(comments(a).locator(".comment-body")).toHaveCount(0);
    await expect(comments(b).locator(".comment-body")).toHaveText(message);
    await a.getByRole("button", { name: "展开批注" }).click();
    await expect(comments(a).locator(".comment-body")).toHaveText(message);

    await comments(a).locator(".comment-body").dblclick();
    const editor = a.getByRole("textbox", { name: "编辑批注正文" });
    await editor.press("Control+End");
    await a.keyboard.insertText("，已核对");
    await editor.press("Escape");
    await expect(comments(b).locator(".comment-body")).toHaveText(
      message + "，已核对",
    );

    const header = await comments(a).locator(".comment-heading").boundingBox();
    const remote = await comments(b).boundingBox();
    if (!header || !remote)
      throw new Error("Expected visible comment geometry");
    await a.mouse.move(header.x + 24, header.y + 16);
    await a.mouse.down();
    await a.mouse.move(header.x + 69, header.y + 48, { steps: 6 });
    await a.mouse.up();
    await expect
      .poll(async () => (await comments(b).boundingBox())?.x)
      .toBe(remote.x + 45);
    await a.getByRole("button", { name: "删除批注" }).click();
    await expect(comments(b)).toHaveCount(0);
    await a.keyboard.press("Control+z");
    await expect(comments(b).locator(".comment-body")).toHaveText(
      message + "，已核对",
    );
    expect([aIssues, bIssues]).toEqual([
      { csp: [], errors: [] },
      { csp: [], errors: [] },
    ]);
  });
});
