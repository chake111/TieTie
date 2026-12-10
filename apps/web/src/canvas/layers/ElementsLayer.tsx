import {
  memo,
  useCallback,
  useLayoutEffect,
  useRef,
  type PointerEvent,
} from "react";
import {
  AVATAR_TONES,
  CARD_TONES,
  FONT_SIZES,
  TEXT_LIMITS,
  type NormalizedElement,
} from "@tietie/shared";
import type { OnlineMember } from "../../sync/awareness";
import type { UndoController } from "../../sync/undo-controller";
import { PlainCollaborativeTextEditor } from "../PlainCollaborativeTextEditor";
import type { Box } from "../actions";

export type Corner = "nw" | "ne" | "sw" | "se";
const corners = [
  { corner: "nw", label: "左上角" },
  { corner: "ne", label: "右上角" },
  { corner: "sw", label: "左下角" },
  { corner: "se", label: "右下角" },
] as const;

export function paintNote(element: HTMLElement, { x, y, w, h }: Box): void {
  element.style.transform = `translate(${x}px, ${y}px)`;
  element.style.width = `${w}px`;
  element.style.minHeight = `${h}px`;
}

interface NoteEvents {
  onRegister(id: string, node: HTMLElement | null): void;
  onPress(id: string, event: PointerEvent<HTMLElement>, corner?: Corner): void;
  onEdit(id: string): void;
  onExit(): void;
  onLimit(): void;
}

interface StickyNoteProps extends NormalizedElement, NoteEvents {
  selected: boolean;
  linking: boolean;
  editing: boolean;
  canEdit: boolean;
  undo: UndoController;
  remoteSelection: readonly OnlineMember[] | undefined;
}

const StickyNote = memo(function StickyNote({
  id,
  x,
  y,
  w,
  h,
  color,
  fontSize,
  text,
  authorName,
  selected,
  linking,
  editing,
  canEdit,
  undo,
  remoteSelection,
  onRegister,
  onPress,
  onEdit,
  onExit,
  onLimit,
}: StickyNoteProps) {
  const element = useRef<HTMLElement | null>(null);
  const register = useCallback(
    (node: HTMLElement | null) => {
      element.current = node;
      onRegister(id, node);
    },
    [id, onRegister],
  );
  useLayoutEffect(() => {
    if (element.current) paintNote(element.current, { x, y, w, h });
  }, [x, y, w, h]);

  // eslint-disable-next-line security/detect-object-injection -- color and fontSize were normalized against the token lists.
  const tone = CARD_TONES[color];
  // eslint-disable-next-line security/detect-object-injection -- fontSize is a normalized token.
  const font = FONT_SIZES[fontSize];
  return (
    <article
      ref={register}
      aria-label="便签"
      className={`sticky-note ${tone.className}${selected ? " is-selected" : ""}${linking ? " is-link-source" : ""}`}
      onPointerDown={(event) => {
        if (!editing) onPress(id, event);
      }}
      onDoubleClick={(event) => {
        event.stopPropagation();
        if (canEdit && !editing) onEdit(id);
      }}
    >
      {remoteSelection?.map((member, index) => (
        <span
          key={member.sessionId}
          aria-hidden="true"
          className={`remote-selection ${AVATAR_TONES[member.color].className}`}
          ref={(node) => {
            node?.style.setProperty("--selection-offset", `${3 + index * 2}px`);
          }}
        />
      ))}
      {editing ? (
        <PlainCollaborativeTextEditor
          controller={undo}
          target={{ root: "elements", id }}
          ariaLabel="编辑便签"
          maxCodePoints={TEXT_LIMITS.sticky.soft}
          className={`note-text note-editor ${font.className}`}
          onExit={onExit}
          onLimit={onLimit}
        />
      ) : (
        <div className={`note-text ${font.className}`}>{text}</div>
      )}
      {authorName && <span className="note-author">{authorName}</span>}
      {selected &&
        !editing &&
        canEdit &&
        corners.map(({ corner, label }) => (
          <button
            key={corner}
            type="button"
            className={`note-handle note-handle-${corner}`}
            aria-label={`缩放便签${label}`}
            onPointerDown={(event) => {
              event.stopPropagation();
              onPress(id, event, corner);
            }}
          />
        ))}
    </article>
  );
});

interface ElementsLayerProps extends NoteEvents {
  notes: readonly NormalizedElement[];
  selectedId: string | undefined;
  arrowStart: string | undefined;
  editingId: string | undefined;
  canEdit: boolean;
  undo: UndoController;
  remoteSelections: ReadonlyMap<string, readonly OnlineMember[]>;
}

export function ElementsLayer({
  notes,
  selectedId,
  arrowStart,
  editingId,
  canEdit,
  undo,
  remoteSelections,
  ...events
}: ElementsLayerProps) {
  return (
    <div className="world-layer-pane layer-elements">
      {notes.map((note) => (
        <StickyNote
          key={note.id}
          {...note}
          {...events}
          remoteSelection={remoteSelections.get(note.id)}
          selected={selectedId === note.id}
          linking={arrowStart === note.id}
          editing={editingId === note.id}
          canEdit={canEdit}
          undo={undo}
        />
      ))}
    </div>
  );
}
