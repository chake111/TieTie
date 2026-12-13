import * as Y from "yjs";
import {
  decodeReactionKey,
  type ReactionKey,
  type RoomRoots,
} from "./crdt-schema.js";
import {
  ARROW_STYLES,
  AVATAR_TONES,
  DEFAULT_TOKENS,
  ELEMENT_TYPES,
  FONT_SIZES,
  NOTE_FONTS,
  OBJECT_SIZES,
  PEN,
  SHAPE_COLORS,
  STICKY_COLORS,
  STROKE_TONES,
  TEXT_LIMITS,
  UNTITLED_ZONE,
  WORLD_MAX,
  WORLD_MIN,
  ZONE_TONES,
  type ArrowStyle,
  type AvatarColor,
  type ElementType,
  type FontSize,
  type NoteFont,
  type ShapeColor,
  type StrokeColor,
  type ZoneColor,
} from "./tokens.js";
import {
  normalizeTitle,
  sanitizeNickname,
  truncateCodePoints,
} from "./unicode.js";

const ENTITY_ID = /^[A-Za-z0-9_-]{1,64}$/;
const zoneColors = Object.keys(ZONE_TONES) as ZoneColor[];
const strokeColors = Object.keys(STROKE_TONES) as StrokeColor[];
const avatarColors = Object.keys(AVATAR_TONES) as AvatarColor[];
const noteFonts = Object.keys(NOTE_FONTS) as NoteFont[];
const fontSizes = Object.keys(FONT_SIZES) as FontSize[];

interface Position {
  readonly x: number;
  readonly y: number;
}

interface Dimensions {
  readonly w: number;
  readonly h: number;
}

interface Author {
  readonly authorId: string;
  readonly authorName: string;
}

export interface NormalizedZone extends Position, Dimensions {
  readonly id: string;
  readonly color: ZoneColor;
  readonly zIndex: number;
  readonly title: string;
}

export interface NormalizedElement extends Position, Dimensions, Author {
  readonly id: string;
  readonly type: ElementType;
  readonly color: ShapeColor;
  readonly avatarColor?: AvatarColor;
  readonly fontSize: FontSize;
  readonly fontFamily?: NoteFont;
  readonly zIndex: number;
  readonly text: string;
}

export interface NormalizedArrow {
  readonly id: string;
  readonly fromId: string;
  readonly toId: string;
  readonly color: StrokeColor;
  readonly style: ArrowStyle;
  readonly label: string;
  readonly dangling: boolean;
}

export interface NormalizedStroke extends Position {
  readonly id: string;
  readonly color: StrokeColor;
  readonly points: readonly number[];
}

export interface NormalizedComment extends Position, Author {
  readonly id: string;
  readonly avatarColor: AvatarColor;
  readonly createdAt: number;
  readonly text: string;
}

export interface NormalizedRoom {
  readonly title: string;
  readonly zones: ReadonlyMap<string, NormalizedZone>;
  readonly elements: ReadonlyMap<string, NormalizedElement>;
  readonly arrows: ReadonlyMap<string, NormalizedArrow>;
  readonly strokes: ReadonlyMap<string, NormalizedStroke>;
  readonly comments: ReadonlyMap<string, NormalizedComment>;
  readonly reactions: readonly ReactionKey[];
}

function identifier(value: unknown): string {
  return typeof value === "string" && ENTITY_ID.test(value) ? value : "";
}

function objectFields(id: string, value: unknown): Y.Map<unknown> | undefined {
  return identifier(id) && value instanceof Y.Map ? value : undefined;
}

function allowed<T extends string>(
  value: unknown,
  tokens: readonly T[],
): T | undefined {
  return tokens.find((token) => token === value);
}

function numberOr(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function position(fields: Y.Map<unknown>): Position {
  return {
    x: clamp(numberOr(fields.get("x"), 0), WORLD_MIN, WORLD_MAX),
    y: clamp(numberOr(fields.get("y"), 0), WORLD_MIN, WORLD_MAX),
  };
}

function dimensions(
  fields: Y.Map<unknown>,
  kind: "zone" | ElementType,
): Dimensions {
  // eslint-disable-next-line security/detect-object-injection -- kind is a closed union.
  const size = OBJECT_SIZES[kind];
  const {
    default: [defaultW, defaultH],
    min: [minW, minH],
    max: [maxW, maxH],
  } = size;
  const w = clamp(numberOr(fields.get("w"), defaultW), minW, maxW);
  const h = clamp(numberOr(fields.get("h"), defaultH), minH, maxH);
  if (kind === "circle") {
    const diameter = Math.min(w, h);
    return { w: diameter, h: diameter };
  }
  return { w, h };
}

function author(fields: Y.Map<unknown>): Author {
  return {
    authorId: identifier(fields.get("authorId")),
    authorName: sanitizeNickname(fields.get("authorName")),
  };
}

function readText(value: unknown): string {
  return value instanceof Y.Text ? value.toString() : "";
}

export function normalizeZone(
  id: string,
  value: unknown,
): NormalizedZone | undefined {
  const fields = objectFields(id, value);
  if (!fields) return undefined;
  return {
    id,
    ...position(fields),
    ...dimensions(fields, "zone"),
    color: allowed(fields.get("color"), zoneColors) ?? DEFAULT_TOKENS.zoneColor,
    zIndex: numberOr(fields.get("zIndex"), 0),
    title: readText(fields.get("title")).trim() || UNTITLED_ZONE,
  };
}

export function normalizeElement(
  id: string,
  value: unknown,
): NormalizedElement | undefined {
  const fields = objectFields(id, value);
  if (!fields) return undefined;
  const type = allowed(fields.get("type"), ELEMENT_TYPES);
  if (!type) return undefined;
  const sticky = type === "sticky";
  const fontFamily = sticky
    ? allowed(fields.get("fontFamily"), noteFonts)
    : undefined;
  const avatarColor = sticky
    ? allowed(fields.get("avatarColor"), avatarColors)
    : undefined;
  const color = sticky
    ? (allowed(fields.get("color"), STICKY_COLORS) ??
      DEFAULT_TOKENS.stickyColor)
    : (allowed(fields.get("color"), SHAPE_COLORS) ?? DEFAULT_TOKENS.shapeColor);
  return {
    id,
    type,
    ...position(fields),
    ...dimensions(fields, type),
    ...author(fields),
    ...(avatarColor ? { avatarColor } : {}),
    color,
    ...(fontFamily ? { fontFamily } : {}),
    fontSize:
      allowed(fields.get("fontSize"), fontSizes) ?? DEFAULT_TOKENS.fontSize,
    zIndex: numberOr(fields.get("zIndex"), 0),
    text: truncateCodePoints(
      readText(fields.get("text")),
      sticky ? TEXT_LIMITS.sticky.hard : TEXT_LIMITS.shape.hard,
    ),
  };
}

export function normalizeArrow(
  id: string,
  value: unknown,
  elements: ReadonlyMap<string, NormalizedElement>,
): NormalizedArrow | undefined {
  const fields = objectFields(id, value);
  if (!fields) return undefined;
  const fromId = identifier(fields.get("fromId"));
  const toId = identifier(fields.get("toId"));
  return {
    id,
    fromId,
    toId,
    color:
      allowed(fields.get("color"), strokeColors) ?? DEFAULT_TOKENS.arrowColor,
    style:
      allowed(fields.get("style"), ARROW_STYLES) ?? DEFAULT_TOKENS.arrowStyle,
    label: readText(fields.get("label")),
    dangling: fromId === toId || !elements.has(fromId) || !elements.has(toId),
  };
}

export function normalizeStroke(
  id: string,
  value: unknown,
): NormalizedStroke | undefined {
  const fields = objectFields(id, value);
  if (!fields) return undefined;
  const rawPoints: unknown = fields.get("points");
  if (!Array.isArray(rawPoints)) return undefined;
  const points: number[] = [];
  for (
    let index = 0;
    index + 1 < rawPoints.length && points.length < 2 * PEN.maxPoints;
    index += 2
  ) {
    const x = numberOr(rawPoints.at(index), NaN);
    const y = numberOr(rawPoints.at(index + 1), NaN);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    points.push(clamp(x, WORLD_MIN, WORLD_MAX), clamp(y, WORLD_MIN, WORLD_MAX));
  }
  if (points.length < 4) return undefined;
  return {
    id,
    ...position(fields),
    points,
    color:
      allowed(fields.get("color"), strokeColors) ?? DEFAULT_TOKENS.penColor,
  };
}

export function normalizeComment(
  id: string,
  value: unknown,
): NormalizedComment | undefined {
  const fields = objectFields(id, value);
  if (!fields) return undefined;
  return {
    id,
    ...position(fields),
    ...author(fields),
    avatarColor:
      allowed(fields.get("avatarColor"), avatarColors) ??
      DEFAULT_TOKENS.avatarColor,
    createdAt: Math.max(0, numberOr(fields.get("createdAt"), 0)),
    text: truncateCodePoints(
      readText(fields.get("text")),
      TEXT_LIMITS.comment.hard,
    ),
  };
}

export function normalizeReaction(
  key: string,
  value: unknown,
  elements: ReadonlyMap<string, NormalizedElement>,
): ReactionKey | undefined {
  if (value !== 1) return undefined;
  const reaction = decodeReactionKey(key);
  return reaction && elements.has(reaction.elementId) ? reaction : undefined;
}

function projectMap<T>(
  map: Y.Map<Y.Map<unknown>>,
  project: (id: string, value: unknown) => T | undefined,
): Map<string, T> {
  const normalized = new Map<string, T>();
  for (const [id, value] of map) {
    const view = project(id, value);
    if (view !== undefined) normalized.set(id, view);
  }
  return normalized;
}

export function normalizeRoom(roots: RoomRoots): NormalizedRoom {
  const elements = projectMap(roots.elements, normalizeElement);
  const reactions: ReactionKey[] = [];
  for (const [key, value] of roots.reactions) {
    const reaction = normalizeReaction(key, value, elements);
    if (reaction) reactions.push(reaction);
  }
  return {
    title: normalizeTitle(readText(roots.meta.get("title"))),
    zones: projectMap(roots.zones, normalizeZone),
    elements,
    arrows: projectMap(roots.arrows, (id, value) =>
      normalizeArrow(id, value, elements),
    ),
    strokes: projectMap(roots.strokes, normalizeStroke),
    comments: projectMap(roots.comments, normalizeComment),
    reactions,
  };
}
