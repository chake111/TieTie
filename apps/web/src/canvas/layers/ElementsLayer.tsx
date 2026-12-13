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
  DEFAULT_TOKENS,
  FONT_SIZES,
  TEXT_LIMITS,
  type ElementType,
  type NormalizedElement,
  type ReactionEmoji,
} from "@tietie/shared";
import { NoteAvatar } from "../../components/NoteAvatar";
import { ReactionButtons } from "../../components/ReactionButtons";
import type { OnlineMember } from "../../sync/awareness";
import type { UndoController } from "../../sync/undo-controller";
import type {
  ElementReactions,
  ReactionDirectory,
} from "../../sync/reactions-index";
import { PlainCollaborativeTextEditor } from "../PlainCollaborativeTextEditor";
import { corners, type Box, type Corner } from "../actions";

export function paintElement(
  element: HTMLElement,
  { x, y, w, h }: Box,
  sticky: boolean,
): void {
  element.style.transform = `translate(${x}px, ${y}px)`;
  element.style.width = `${w}px`;
  element.style.minHeight = sticky ? `${h}px` : "";
  element.style.height = sticky ? "" : `${h}px`;
}

interface ElementEvents {
  onRegister(id: string, node: HTMLElement | null): void;
  onPress(id: string, event: PointerEvent<HTMLElement>, corner?: Corner): void;
  onEdit(id: string): void;
  onExit(reason: "done" | "blur" | "target-removed"): void;
  onLimit(type: ElementType): void;
  onReact(id: string, emoji: ReactionEmoji): void;
}

interface ElementProps extends NormalizedElement, ElementEvents {
  queueOverflow(body: HTMLDivElement, indicator: HTMLSpanElement): () => void;
  selected: boolean;
  showHandles: boolean;
  linking: boolean;
  editing: boolean;
  canEdit: boolean;
  undo: UndoController;
  remoteSelection: readonly OnlineMember[] | undefined;
  votes: ElementReactions | undefined;
  clientId: string;
}

const CanvasElement = memo(function CanvasElement({
  id,
  type,
  x,
  y,
  w,
  h,
  color,
  fontSize,
  fontFamily,
  text,
  authorName,
  avatarColor = DEFAULT_TOKENS.avatarColor,
  selected,
  showHandles,
  linking,
  editing,
  canEdit,
  undo,
  remoteSelection,
  votes,
  clientId,
  queueOverflow,
  onRegister,
  onPress,
  onEdit,
  onExit,
  onLimit,
  onReact,
}: ElementProps) {
  const sticky = type === "sticky";
  const label = sticky ? "便签" : type === "circle" ? "圆形" : "矩形";
  const element = useRef<HTMLElement | null>(null);
  const shapeText = useRef<HTMLDivElement>(null);
  const overflow = useRef<HTMLSpanElement>(null);
  const register = useCallback(
    (node: HTMLElement | null) => {
      element.current = node;
      onRegister(id, node);
    },
    [id, onRegister],
  );
  useLayoutEffect(() => {
    if (element.current) paintElement(element.current, { x, y, w, h }, sticky);
  }, [x, y, w, h, sticky]);
  useLayoutEffect(() => {
    const body = shapeText.current;
    const indicator = overflow.current;
    if (body && indicator) return queueOverflow(body, indicator);
  }, [editing, fontFamily, fontSize, h, queueOverflow, text, type, w]);

  // eslint-disable-next-line security/detect-object-injection -- color and fontSize were normalized against the token lists.
  const tone = CARD_TONES[color];
  // eslint-disable-next-line security/detect-object-injection -- fontSize is a normalized token.
  const font = FONT_SIZES[fontSize];
  const typeface = sticky ? "typeface-" + (fontFamily ?? "sans") : "";
  const body = editing ? (
    <PlainCollaborativeTextEditor
      controller={undo}
      target={{ root: "elements", id }}
      ariaLabel={sticky ? "编辑便签" : "编辑图形正文"}
      maxCodePoints={sticky ? TEXT_LIMITS.sticky.soft : TEXT_LIMITS.shape.soft}
      className={`${sticky ? "note-text note-editor" : "shape-text shape-editor"} ${font.className} ${typeface}`}
      onExit={onExit}
      onLimit={() => onLimit(type)}
    />
  ) : (
    <div
      ref={sticky ? undefined : shapeText}
      className={`${sticky ? "note-text" : "shape-text"} ${font.className} ${typeface}`}
    >
      {text}
    </div>
  );
  return (
    <article
      ref={register}
      aria-label={label}
      className={`${sticky ? "sticky-note" : `canvas-shape shape-${type}`} ${tone.className}${selected ? " is-selected" : ""}${linking ? " is-link-source" : ""}`}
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
      {sticky ? (
        body
      ) : (
        <div className="shape-body">
          {body}
          {!editing && (
            <span
              ref={overflow}
              className="shape-overflow"
              role="img"
              aria-label="正文有未显示内容"
              hidden
            >
              …
            </span>
          )}
        </div>
      )}
      {sticky && authorName && (
        <span className="note-author">
          <NoteAvatar
            variant="signature"
            nickname={authorName}
            color={avatarColor}
          />
          <span>{authorName}</span>
        </span>
      )}
      {!editing && (
        <ReactionButtons
          votes={votes}
          clientId={clientId}
          compact
          canEdit={canEdit}
          onReact={(emoji) => onReact(id, emoji)}
        />
      )}
      {showHandles &&
        !editing &&
        canEdit &&
        corners.map(({ corner, label: cornerLabel }) => (
          <button
            key={corner}
            type="button"
            className={`object-handle object-handle-${corner}`}
            aria-label={`缩放${label}${cornerLabel}`}
            onPointerDown={(event) => {
              onPress(id, event, corner);
            }}
          />
        ))}
    </article>
  );
});

interface ElementsLayerProps extends ElementEvents {
  elements: readonly NormalizedElement[];
  selectedIds: ReadonlySet<string> | undefined;
  arrowStart: string | undefined;
  editingId: string | undefined;
  canEdit: boolean;
  undo: UndoController;
  remoteSelections: ReadonlyMap<string, readonly OnlineMember[]>;
  reactions: ReactionDirectory;
  clientId: string;
}

function inactiveExit() {}

export function ElementsLayer({
  elements,
  selectedIds,
  arrowStart,
  editingId,
  canEdit,
  undo,
  remoteSelections,
  reactions,
  clientId,
  ...events
}: ElementsLayerProps) {
  const pendingOverflow = useRef(new Map<HTMLDivElement, HTMLSpanElement>());
  const queueOverflow = useCallback(
    (body: HTMLDivElement, indicator: HTMLSpanElement) => {
      const pending = pendingOverflow.current;
      pending.set(body, indicator);
      return () => {
        pending.delete(body);
      };
    },
    [],
  );
  // Child layout effects finish positioning all shapes before this batch runs.
  useLayoutEffect(() => {
    const pending = pendingOverflow.current;
    if (!pending.size) return;
    const changes: [HTMLSpanElement, boolean][] = [];
    for (const [body, indicator] of pending) {
      const hidden = body.scrollHeight <= body.clientHeight;
      if (indicator.hidden !== hidden) changes.push([indicator, hidden]);
    }
    pending.clear();
    for (const [indicator, hidden] of changes) indicator.hidden = hidden;
  });

  return (
    <div className="world-layer-pane layer-elements">
      {elements.map((element) => (
        <CanvasElement
          key={element.id}
          {...element}
          {...events}
          onExit={editingId === element.id ? events.onExit : inactiveExit}
          queueOverflow={queueOverflow}
          remoteSelection={remoteSelections.get(element.id)}
          votes={reactions.get(element.id)}
          clientId={clientId}
          selected={selectedIds?.has(element.id) ?? false}
          showHandles={selectedIds?.size === 1 && selectedIds.has(element.id)}
          linking={arrowStart === element.id}
          editing={canEdit && editingId === element.id}
          canEdit={canEdit}
          undo={undo}
        />
      ))}
    </div>
  );
}
