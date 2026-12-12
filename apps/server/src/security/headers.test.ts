import { expect, it } from "vitest";
import { buildSecurityHeaders, isAllowedWsOrigin } from "./headers.js";

it("returns the strict deployed CSP and accepts an exact, singular Origin", () => {
  const headers = buildSecurityHeaders("wss://board.example.org");
  expect(headers["Content-Security-Policy"].split("; ")).toEqual([
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self'",
    "style-src-attr 'none'",
    "img-src 'self' data:",
    "font-src 'self'",
    "connect-src 'self' wss://board.example.org",
    "object-src 'none'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'",
  ]);
  expect(headers["Referrer-Policy"]).toBe("no-referrer");
  const allowed = ["https://board.example.org"];
  expect(isAllowedWsOrigin("https://board.example.org", allowed)).toBe(true);
  expect(isAllowedWsOrigin(undefined, allowed)).toBe(false);
  expect(isAllowedWsOrigin(["https://board.example.org"], allowed)).toBe(false);
  expect(isAllowedWsOrigin("https://board.example.org/", allowed)).toBe(false);
});

it("puts the two frame parents only in the CSP frame-ancestors directive", () => {
  const parents = ["https://modelscope.cn", "https://www.modelscope.cn"];
  const appOrigin = "https://tietie.example.org";
  const wsOrigin = "wss://tietie.example.org";
  const headers = buildSecurityHeaders(wsOrigin, parents);
  expect(headers).toEqual({
    ...buildSecurityHeaders(wsOrigin),
    "Content-Security-Policy": buildSecurityHeaders(wsOrigin)[
      "Content-Security-Policy"
    ].replace("frame-ancestors 'none'", `frame-ancestors ${parents.join(" ")}`),
  });
  expect(isAllowedWsOrigin(appOrigin, [appOrigin])).toBe(true);
  for (const parent of parents) {
    expect(isAllowedWsOrigin(parent, [appOrigin])).toBe(false);
  }
});
