import * as Y from "yjs";
import {
  countRoomObjects,
  DUPLICATE_OFFSET,
  getRoomRoots,
  normalizeRoom,
  selectVisibleArrows,
  WORLD_MAX,
  WORLD_MIN,
} from "@tietie/shared";
import { clamp, compareZOrder } from "../canvas/actions";
import { newEntityId, type Identity } from "../store/identity-store";
import type { UndoController } from "./undo-controller";

export function duplicateObjects(
  doc: Y.Doc,
  undo: UndoController,
  ids: ReadonlySet<string>,
  author: Identity,
  limit: number,
): string[] | undefined {
  const roots = getRoomRoots(doc);
  const view = normalizeRoom(roots);
  const elements = [...view.elements.values()]
    .filter(({ id }) => ids.has(id))
    .sort(compareZOrder);
  const strokes = [...view.strokes.values()].filter(({ id }) => ids.has(id));
  const comments = [...view.comments.values()].filter(({ id }) => ids.has(id));
  if (!elements.length && !strokes.length && !comments.length) return [];
  const arrows = selectVisibleArrows(view.arrows.values()).filter(
    ({ fromId, toId }) => ids.has(fromId) && ids.has(toId),
  );
  if (
    countRoomObjects(view) +
      elements.length +
      strokes.length +
      comments.length +
      arrows.length >
    limit
  )
    return;
  let top = 0;
  for (const { zIndex } of view.elements.values()) top = Math.max(top, zIndex);

  const copies = new Map(elements.map(({ id }) => [id, newEntityId()]));
  const strokeIds: string[] = [];
  const commentIds: string[] = [];
  undo.performCanvasAction(() => {
    for (const element of elements) {
      const { id: original, x, y, w, h, type, color, fontSize, text } = element;
      const id = copies.get(original)!;
      roots.elements.set(
        id,
        new Y.Map<unknown>(
          Object.entries({
            id,
            type,
            color,
            fontSize,
            ...(element.fontFamily ? { fontFamily: element.fontFamily } : {}),
            x: clamp(x + DUPLICATE_OFFSET.x, WORLD_MIN, WORLD_MAX),
            y: clamp(y + DUPLICATE_OFFSET.y, WORLD_MIN, WORLD_MAX),
            w,
            h,
            authorId: author.clientId,
            authorName: author.nickname,
            ...(type === "sticky" ? { avatarColor: author.color } : {}),
            zIndex: ++top,
            text: new Y.Text(text),
          }),
        ),
      );
    }
    for (const { x, y, points, color } of strokes) {
      const id = newEntityId();
      strokeIds.push(id);
      roots.strokes.set(
        id,
        new Y.Map<unknown>(
          Object.entries({
            id,
            x: clamp(x + DUPLICATE_OFFSET.x, WORLD_MIN, WORLD_MAX),
            y: clamp(y + DUPLICATE_OFFSET.y, WORLD_MIN, WORLD_MAX),
            points: [...points],
            color,
          }),
        ),
      );
    }
    for (const { x, y, text } of comments) {
      const id = newEntityId();
      commentIds.push(id);
      roots.comments.set(
        id,
        new Y.Map<unknown>(
          Object.entries({
            id,
            x: clamp(x + DUPLICATE_OFFSET.x, WORLD_MIN, WORLD_MAX),
            y: clamp(y + DUPLICATE_OFFSET.y, WORLD_MIN, WORLD_MAX),
            authorId: author.clientId,
            authorName: author.nickname,
            avatarColor: author.color,
            createdAt: Date.now(),
            text: new Y.Text(text),
          }),
        ),
      );
    }
    for (const arrow of arrows) {
      const id = newEntityId();
      roots.arrows.set(
        id,
        new Y.Map<unknown>(
          Object.entries({
            id,
            fromId: copies.get(arrow.fromId)!,
            toId: copies.get(arrow.toId)!,
            style: arrow.style,
            color: arrow.color,
            label: new Y.Text(arrow.label),
          }),
        ),
      );
    }
  });
  return [...copies.values(), ...strokeIds, ...commentIds];
}
