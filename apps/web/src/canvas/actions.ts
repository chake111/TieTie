import * as Y from "yjs";
import {
  countRoomObjects,
  DEFAULT_TOKENS,
  getRoomRoots,
  normalizeRoom,
  OBJECT_SIZES,
  TEXT_LIMITS,
  truncateCodePoints,
  WORLD_MAX,
  WORLD_MIN,
  type ElementType,
  type ArrowStyle,
  type FontSize,
  type NoteFont,
  type ShapeColor,
  type StickyColor,
  type StrokeColor,
  type ZoneColor,
} from "@tietie/shared";
import { newEntityId, type Identity } from "../store/identity-store";
import type { Selection } from "../store/ui-store";
import type { UndoController } from "../sync/undo-controller";

export interface Point {
  x: number;
  y: number;
}

export interface Box extends Point {
  w: number;
  h: number;
}

export type ObjectRoot = "elements" | "zones";
export type ObjectShape = ElementType | "zone";
export type Corner = "nw" | "ne" | "sw" | "se";
export const corners = [
  { corner: "nw", label: "左上角" },
  { corner: "ne", label: "右上角" },
  { corner: "sw", label: "左下角" },
  { corner: "se", label: "右下角" },
] as const;

export function compareZOrder(
  left: { zIndex: number; id: string },
  right: { zIndex: number; id: string },
): number {
  return (
    left.zIndex - right.zIndex ||
    (left.id < right.id ? -1 : left.id > right.id ? 1 : 0)
  );
}

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function resizeObject(
  box: Box,
  dx: number,
  dy: number,
  corner: Corner,
  shape: ObjectShape,
): Box {
  const left = corner.endsWith("w");
  const top = corner.startsWith("n");
  // eslint-disable-next-line security/detect-object-injection -- shape is a fixed geometry token.
  const limits = OBJECT_SIZES[shape];
  const {
    min: [minW, minH],
    max: [maxW, maxH],
  } = limits;
  const horizontal = left ? -dx : dx;
  const vertical = top ? -dy : dy;
  const diameterDelta = Math.abs(dx) >= Math.abs(dy) ? horizontal : vertical;
  const w = clamp(
    box.w + (shape === "circle" ? diameterDelta : horizontal),
    minW,
    maxW,
  );
  const h = shape === "circle" ? w : clamp(box.h + vertical, minH, maxH);
  return {
    x: clamp(left ? box.x + box.w - w : box.x, WORLD_MIN, WORLD_MAX),
    y: clamp(top ? box.y + box.h - h : box.y, WORLD_MIN, WORLD_MAX),
    w,
    h,
  };
}

export function roomHasSpace(doc: Y.Doc, limit: number): boolean {
  return countRoomObjects(normalizeRoom(getRoomRoots(doc))) < limit;
}

export function addElement(
  doc: Y.Doc,
  undo: UndoController,
  point: Point,
  author: Identity,
  limit: number,
  type: ElementType = "sticky",
  stickyColor: StickyColor = DEFAULT_TOKENS.stickyColor,
  stickyFont: FontSize = DEFAULT_TOKENS.fontSize,
  fontFamily: NoteFont = "sans",
  draft = false,
): string | undefined {
  const roots = getRoomRoots(doc);
  const view = normalizeRoom(roots);
  if (countRoomObjects(view) >= limit) return undefined;
  // eslint-disable-next-line security/detect-object-injection -- type is a fixed element token.
  const [w, h] = OBJECT_SIZES[type].default;
  const id = newEntityId();
  if (draft && type === "sticky") undo.beginNoteDraft(id);
  let maxZ = 0;
  for (const element of view.elements.values())
    maxZ = Math.max(maxZ, element.zIndex);
  undo.performCanvasAction(
    () => {
      roots.elements.set(
        id,
        new Y.Map<unknown>(
          Object.entries({
            id,
            type,
            x: clamp(point.x, WORLD_MIN, WORLD_MAX),
            y: clamp(point.y, WORLD_MIN, WORLD_MAX),
            w,
            h,
            color: type === "sticky" ? stickyColor : DEFAULT_TOKENS.shapeColor,
            ...(type === "sticky" && fontFamily !== "sans"
              ? { fontFamily }
              : {}),
            fontSize: type === "sticky" ? stickyFont : DEFAULT_TOKENS.fontSize,
            zIndex: maxZ + 1,
            authorId: author.clientId,
            authorName: author.nickname,
            ...(type === "sticky" ? { avatarColor: author.color } : {}),
            text: new Y.Text(),
          }),
        ),
      );
    },
    { elementId: id },
  );
  return id;
}

export function addArrow(
  doc: Y.Doc,
  undo: UndoController,
  fromId: string,
  toId: string,
  limit: number,
): string | undefined {
  const roots = getRoomRoots(doc);
  const view = normalizeRoom(roots);
  if (
    fromId === toId ||
    !view.elements.has(fromId) ||
    !view.elements.has(toId) ||
    countRoomObjects(view) >= limit ||
    [...view.arrows.values()].some(
      (arrow) => arrow.fromId === fromId && arrow.toId === toId,
    )
  )
    return undefined;
  const id = newEntityId();
  undo.performCanvasAction(() => {
    roots.arrows.set(
      id,
      new Y.Map<unknown>(
        Object.entries({
          id,
          fromId,
          toId,
          color: DEFAULT_TOKENS.arrowColor,
          style: DEFAULT_TOKENS.arrowStyle,
          label: new Y.Text(),
        }),
      ),
    );
  });
  return id;
}

export function zoneBounds(start: Point, end: Point): Box {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const corner: Corner = `${dy < 0 ? "n" : "s"}${dx < 0 ? "w" : "e"}`;
  return resizeObject({ ...start, w: 0, h: 0 }, dx, dy, corner, "zone");
}

export function addZone(
  doc: Y.Doc,
  undo: UndoController,
  point: Point | Box,
  limit: number,
): string | undefined {
  const roots = getRoomRoots(doc);
  const view = normalizeRoom(roots);
  if (countRoomObjects(view) >= limit) return undefined;
  const [w, h] = "w" in point ? [point.w, point.h] : OBJECT_SIZES.zone.default;
  let maxZ = 0;
  for (const zone of view.zones.values()) maxZ = Math.max(maxZ, zone.zIndex);
  const id = newEntityId();
  undo.performCanvasAction(() =>
    roots.zones.set(
      id,
      new Y.Map<unknown>(
        Object.entries({
          id,
          x: clamp(point.x, WORLD_MIN, WORLD_MAX),
          y: clamp(point.y, WORLD_MIN, WORLD_MAX),
          w,
          h,
          color: DEFAULT_TOKENS.zoneColor,
          zIndex: maxZ + 1,
          title: new Y.Text(),
        }),
      ),
    ),
  );
  return id;
}

export function addStroke(
  doc: Y.Doc,
  undo: UndoController,
  origin: Point,
  points: readonly number[],
  color: StrokeColor,
  limit: number,
): string | undefined {
  if (points.length < 4 || !roomHasSpace(doc, limit)) return;
  const { strokes } = getRoomRoots(doc);
  const id = newEntityId();
  undo.performCanvasAction(() =>
    strokes.set(
      id,
      new Y.Map<unknown>(
        Object.entries({
          id,
          color,
          x: origin.x,
          y: origin.y,
          points: [...points],
        }),
      ),
    ),
  );
  return id;
}

export function addComment(
  doc: Y.Doc,
  undo: UndoController,
  point: Point,
  body: string,
  author: Identity,
  limit: number,
): string | undefined {
  const text = truncateCodePoints(body, TEXT_LIMITS.comment.soft);
  if (!text.trim() || !roomHasSpace(doc, limit)) return;
  const { comments } = getRoomRoots(doc);
  const id = newEntityId();
  undo.performCanvasAction(() =>
    comments.set(
      id,
      new Y.Map<unknown>(
        Object.entries({
          id,
          x: clamp(point.x, WORLD_MIN, WORLD_MAX),
          y: clamp(point.y, WORLD_MIN, WORLD_MAX),
          authorId: author.clientId,
          authorName: author.nickname,
          avatarColor: author.color,
          createdAt: Date.now(),
          text: new Y.Text(text),
        }),
      ),
    ),
  );
  return id;
}

export function updateObjectGeometry(
  doc: Y.Doc,
  undo: UndoController,
  root: ObjectRoot,
  id: string,
  original: Box,
  current: Box,
): void {
  const roots = getRoomRoots(doc);
  // eslint-disable-next-line security/detect-object-injection -- root is a fixed collection key.
  const object = roots[root].get(id);
  if (!object) return;
  undo.performCanvasAction(() => {
    for (const field of ["x", "y", "w", "h"] as const) {
      // eslint-disable-next-line security/detect-object-injection -- field is one of the four geometry keys.
      const value = current[field];
      // eslint-disable-next-line security/detect-object-injection -- the same key indexes the original box.
      if (value !== original[field] && value !== object.get(field))
        object.set(field, value);
    }
  });
}

export function moveObjects(
  doc: Y.Doc,
  undo: UndoController,
  positions: ReadonlyMap<string, Point>,
  original: ReadonlyMap<string, Point>,
): void {
  const { elements, strokes, comments } = getRoomRoots(doc);
  undo.performCanvasAction(() => {
    for (const [id, { x, y }] of positions) {
      const object = elements.get(id) ?? strokes.get(id) ?? comments.get(id);
      const start = original.get(id);
      if (!object || !start) continue;
      if (x !== start.x && object.get("x") !== x) object.set("x", x);
      if (y !== start.y && object.get("y") !== y) object.set("y", y);
    }
  });
}

export function changeObjectColor(
  doc: Y.Doc,
  undo: UndoController,
  root: ObjectRoot,
  id: string,
  color: ShapeColor | ZoneColor,
): void {
  const roots = getRoomRoots(doc);
  // eslint-disable-next-line security/detect-object-injection -- root is a fixed collection key.
  const object = roots[root].get(id);
  if (object && object.get("color") !== color)
    undo.performCanvasAction(() => object.set("color", color), {
      preserveTextEdit: root === "elements",
      elementId: root === "elements" ? id : undefined,
    });
}

export function changeNoteFont(
  doc: Y.Doc,
  undo: UndoController,
  id: string,
  font: NoteFont,
) {
  const element = getRoomRoots(doc).elements.get(id);
  if (
    element?.get("type") === "sticky" &&
    (element.get("fontFamily") ?? "sans") !== font
  ) {
    undo.performCanvasAction(() => element.set("fontFamily", font), {
      preserveTextEdit: true,
      elementId: id,
    });
  }
}

export function changeElementFontSize(
  doc: Y.Doc,
  undo: UndoController,
  id: string,
  size: FontSize,
): void {
  const element = getRoomRoots(doc).elements.get(id);
  if (element && element.get("fontSize") !== size) {
    undo.performCanvasAction(() => element.set("fontSize", size), {
      preserveTextEdit: true,
      elementId: id,
    });
  }
}

export function changeArrowAppearance(
  doc: Y.Doc,
  undo: UndoController,
  id: string,
  change: { color: StrokeColor } | { style: ArrowStyle },
): void {
  const arrow = getRoomRoots(doc).arrows.get(id);
  if (!arrow) return;
  const [field, value] = Object.entries(change)[0]!;
  if (arrow.get(field) !== value) {
    undo.performCanvasAction(() => arrow.set(field, value));
  }
}

export function deleteSelection(
  doc: Y.Doc,
  undo: UndoController,
  selected: Selection,
): void {
  const { elements, arrows, comments, strokes, zones } = getRoomRoots(doc);
  if (selected.kind === "zone") {
    if (zones.has(selected.id))
      undo.performCanvasAction(() => zones.delete(selected.id));
    return;
  }
  if (selected.kind === "objects") {
    const removed = new Set([...selected.ids].filter((id) => elements.has(id)));
    const ink = [...selected.ids].filter((id) => strokes.has(id));
    const annotations = [...selected.ids].filter((id) => comments.has(id));
    if (!removed.size && !ink.length && !annotations.length) return;
    undo.performCanvasAction(() => {
      for (const id of removed) elements.delete(id);
      for (const id of ink) strokes.delete(id);
      for (const id of annotations) comments.delete(id);
      for (const [id, arrow] of arrows) {
        if (!(arrow instanceof Y.Map)) continue;
        const from = arrow.get("fromId");
        const to = arrow.get("toId");
        if (
          (typeof from === "string" && removed.has(from)) ||
          (typeof to === "string" && removed.has(to))
        ) {
          arrows.delete(id);
        }
      }
    });
    return;
  }

  const representative = arrows.get(selected.id);
  if (!(representative instanceof Y.Map)) return;
  const fromId = representative.get("fromId");
  const toId = representative.get("toId");
  undo.performCanvasAction(() => {
    for (const [id, arrow] of arrows) {
      if (
        arrow instanceof Y.Map &&
        arrow.get("fromId") === fromId &&
        arrow.get("toId") === toId
      )
        arrows.delete(id);
    }
  });
}
