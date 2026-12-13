import { expect, test } from "./helpers/board";

test("the built page and stylesheet load under the server CSP", async ({
  page,
}) => {
  const response = await page.goto("/");
  expect(response?.status()).toBe(200);
  const headers = response?.headers();
  expect(headers?.["referrer-policy"]).toBe("no-referrer");
  expect(headers?.["content-security-policy"]?.split("; ")).toEqual(
    expect.arrayContaining([
      "script-src 'self'",
      "style-src 'self'",
      "style-src-attr 'none'",
    ]),
  );

  await expect(page.getByRole("link", { name: "贴贴板首页" })).toBeVisible();
  await expect(
    page.getByRole("heading", { name: /^今天，想\s*贴点什么\s*？$/, level: 1 }),
  ).toBeVisible();
  for (const selector of [".brand-mark", ".home-drawing"]) {
    await expect
      .poll(() =>
        page
          .locator(selector)
          .evaluate((img: HTMLImageElement) => img.naturalWidth),
      )
      .toBeGreaterThan(0);
  }
  const stylesheet = page.locator('link[rel="stylesheet"]');
  await expect(stylesheet).toHaveCount(1);
  expect(
    await stylesheet.evaluate(
      (link) => link instanceof HTMLLinkElement && link.sheet !== null,
    ),
  ).toBe(true);
});
