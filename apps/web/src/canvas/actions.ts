import * as Y from "yjs";
import {
  countRoomObjects,
  DEFAULT_TOKENS,
  getRoomRoots,
  normalizeRoom,
  OBJECT_SIZES,
  WORLD_MAX,
  WORLD_MIN,
  type StickyColor,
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

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function roomHasSpace(doc: Y.Doc, limit: number): boolean {
  return countRoomObjects(normalizeRoom(getRoomRoots(doc))) < limit;
}

export function addNote(
  doc: Y.Doc,
  undo: UndoController,
  point: Point,
  author: Identity,
  limit: number,
): string | undefined {
  const roots = getRoomRoots(doc);
  const view = normalizeRoom(roots);
  if (countRoomObjects(view) >= limit) return undefined;
  const [w, h] = OBJECT_SIZES.sticky.default;
  const id = newEntityId();
  let maxZ = 0;
  for (const element of view.elements.values())
    maxZ = Math.max(maxZ, element.zIndex);
  undo.performCanvasAction(() => {
    roots.elements.set(
      id,
      new Y.Map<unknown>(
        Object.entries({
          id,
          type: "sticky",
          x: clamp(point.x, WORLD_MIN, WORLD_MAX),
          y: clamp(point.y, WORLD_MIN, WORLD_MAX),
          w,
          h,
          color: DEFAULT_TOKENS.stickyColor,
          fontSize: DEFAULT_TOKENS.fontSize,
          zIndex: maxZ + 1,
          authorId: author.clientId,
          authorName: author.nickname,
          text: new Y.Text(),
        }),
      ),
    );
  });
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
    view.elements.get(fromId)?.type !== "sticky" ||
    view.elements.get(toId)?.type !== "sticky" ||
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

export function updateNoteGeometry(
  doc: Y.Doc,
  undo: UndoController,
  id: string,
  geometry: Point | Box,
): void {
  const note = getRoomRoots(doc).elements.get(id);
  if (!note) return;
  undo.performCanvasAction(() => {
    for (const [key, value] of Object.entries(geometry)) {
      if (note.get(key) !== value) note.set(key, value);
    }
  });
}

export function changeNoteColor(
  doc: Y.Doc,
  undo: UndoController,
  id: string,
  color: StickyColor,
): void {
  const note = getRoomRoots(doc).elements.get(id);
  if (note && note.get("color") !== color)
    undo.performCanvasAction(() => note.set("color", color));
}

export function deleteSelection(
  doc: Y.Doc,
  undo: UndoController,
  selected: Selection,
): void {
  const { elements, arrows } = getRoomRoots(doc);
  if (selected.kind === "element") {
    if (!elements.has(selected.id)) return;
    undo.performCanvasAction(() => {
      elements.delete(selected.id);
      for (const [id, arrow] of arrows) {
        if (
          arrow instanceof Y.Map &&
          (arrow.get("fromId") === selected.id ||
            arrow.get("toId") === selected.id)
        )
          arrows.delete(id);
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
