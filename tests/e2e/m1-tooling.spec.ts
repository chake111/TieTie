import { expect, test } from "@playwright/test";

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

  await expect(page.getByRole("heading", { name: "贴贴板" })).toBeVisible();
  const stylesheet = page.locator('link[rel="stylesheet"]');
  await expect(stylesheet).toHaveCount(1);
  expect(
    await stylesheet.evaluate(
      (link) => link instanceof HTMLLinkElement && link.sheet !== null,
    ),
  ).toBe(true);
});
