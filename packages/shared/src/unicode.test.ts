import { expect, it } from "vitest";
import {
  countCodePoints,
  normalizeTitle,
  sanitizeNickname,
  truncateCodePoints,
} from "./unicode.js";

it("counts and truncates by Unicode code point", () => {
  expect(countCodePoints("甲🙂乙")).toBe(3);
  expect(truncateCodePoints("甲🙂乙", 2)).toBe("甲🙂");
  expect(truncateCodePoints("🙂", 0)).toBe("");
});

it("removes control and bidi characters before applying text limits", () => {
  const controls = "\u0000\u0085\u061c\u200e\u200f\u202a\u202e\u2066\u2069";
  expect(sanitizeNickname(` ${controls}甲${"🙂".repeat(25)} `)).toBe(
    "甲" + "🙂".repeat(23),
  );
  expect(normalizeTitle(` ${controls}${"🙂".repeat(101)} `)).toBe(
    "🙂".repeat(100),
  );
  expect(normalizeTitle(` ${controls} `)).toBe("未命名白板");
  expect(sanitizeNickname(42)).toBe("");
});
