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
