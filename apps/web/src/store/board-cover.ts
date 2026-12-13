import {
  CARD_TONES,
  type NormalizedRoom,
  type ShapeColor,
} from "@tietie/shared";

// Coordinates are quantized to a small virtual canvas. No room contents,
// object identifiers, authors or original world coordinates go to storage.
export interface CoverNote {
  x: number;
  y: number;
  w: number;
  h: number;
  color: ShapeColor;
}
const limit = 48;

export function boardCover(view: NormalizedRoom): CoverNote[] {
  const notes = Array.from(view.elements.values())
    .filter((note) => note.type === "sticky")
    .sort((a, b) => a.zIndex - b.zIndex)
    .slice(-limit);
  if (!notes.length) return [];
  const left = Math.min(...notes.map((n) => n.x));
  const top = Math.min(...notes.map((n) => n.y));
  const width = Math.max(...notes.map((n) => n.x + n.w)) - left;
  const height = Math.max(...notes.map((n) => n.y + n.h)) - top;
  const scale = Math.min(168 / width, 74 / height);
  return notes.map(({ x, y, w, h, color }) => ({
    x: Math.round(100 + (x - left - width / 2) * scale),
    y: Math.round(50 + (y - top - height / 2) * scale),
    w: Math.max(3, Math.round(w * scale)),
    h: Math.max(3, Math.round(h * scale)),
    color,
  }));
}

export function readCover(raw: unknown): CoverNote[] | undefined {
  if (!Array.isArray(raw) || raw.length > limit || !raw.length) return;
  const result: CoverNote[] = [];
  for (const note of raw) {
    if (!note || typeof note !== "object") return;
    const { x, y, w, h, color } = note;
    if (
      ![x, y, w, h].every((n) => Number.isInteger(n) && n >= 0 && n <= 200) ||
      y > 100 ||
      h > 100 ||
      typeof color !== "string" ||
      !Object.hasOwn(CARD_TONES, color)
    )
      return;
    result.push({ x, y, w, h, color: color as ShapeColor });
  }
  return result;
}
