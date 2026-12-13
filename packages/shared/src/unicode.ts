import { TEXT_LIMITS, UNTITLED_BOARD } from "./tokens.js";

const CONTROL_OR_BIDI =
  /\p{Cc}|[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu;

export function countCodePoints(text: string): number {
  return Array.from(text).length;
}

export function truncateCodePoints(text: string, limit: number): string {
  const maximum = Math.trunc(limit);
  if (!(maximum > 0)) return "";
  if (text.length <= maximum) return text;

  let index = 0;
  let remaining = maximum;
  for (const point of text) {
    index += point.length;
    remaining--;
    if (remaining === 0) break;
  }
  return text.slice(0, index);
}

function cleanSingleLine(value: unknown, limit: number): string {
  if (typeof value !== "string") return "";
  return truncateCodePoints(value.replace(CONTROL_OR_BIDI, "").trim(), limit);
}

export function sanitizeNickname(value: unknown): string {
  return cleanSingleLine(value, TEXT_LIMITS.nickname);
}

export function sanitizeTitle(value: unknown): string {
  return cleanSingleLine(value, TEXT_LIMITS.title);
}

export function normalizeTitle(value: unknown): string {
  return sanitizeTitle(value) || UNTITLED_BOARD;
}
