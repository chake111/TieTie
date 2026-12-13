import { NoteAvatar } from "../../components/NoteAvatar";
import { BoardIcon } from "../../components/BoardIcon";
import {
  Fragment,
  memo,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent,
} from "react";
import {
  AVATAR_TONES,
  TEXT_LIMITS,
  truncateCodePoints,
  type NormalizedComment,
} from "@tietie/shared";
import type { OnlineMember } from "../../sync/awareness";
import type { UndoController } from "../../sync/undo-controller";
import type { Point } from "../actions";
import { PlainCollaborativeTextEditor } from "../PlainCollaborativeTextEditor";

export function splitMentions(
  text: string,
): { value: string; mention: boolean }[] {
  return text.split(/(@[\p{L}\p{N}_-]+)/gu).map((value, index) => ({
    value,
    mention: index % 2 === 1,
  }));
}

function paintPosition(node: HTMLElement, { x, y }: Point): void {
  node.style.transform = `translate(${x}px, ${y}px)`;
}

interface CommentEvents {
  register(id: string, node: HTMLElement | null): void;
  onPress(id: string, event: PointerEvent<HTMLElement>): void;
  onEdit(id: string): void;
  onToggle(id: string): void;
  onDelete(id: string): void;
  onExit(): void;
  onLimit(): void;
}

interface CommentProps extends NormalizedComment, CommentEvents {
  selected: boolean;
  collapsed: boolean;
  editing: boolean;
  canEdit: boolean;
  canDelete: boolean;
  undo: UndoController;
  remoteSelection: readonly OnlineMember[] | undefined;
}

const Comment = memo(function Comment({
  id,
  x,
  y,
  text,
  authorName,
  avatarColor,
  selected,
  collapsed,
  editing,
  canEdit,
  canDelete,
  undo,
  remoteSelection,
  register,
  onPress,
  onEdit,
  onToggle,
  onDelete,
  onExit,
  onLimit,
}: CommentProps) {
  const element = useRef<HTMLElement>(null);
  const attach = useCallback(
    (node: HTMLElement | null) => {
      element.current = node;
      register(id, node);
    },
    [id, register],
  );
  useLayoutEffect(() => {
    if (element.current) paintPosition(element.current, { x, y });
  }, [x, y]);
  return (
    <article
      ref={attach}
      aria-label="批注"
      className={`canvas-comment${collapsed ? " is-collapsed" : ""}${selected ? " is-selected" : ""}`}
    >
      {remoteSelection?.map((member, index) => (
        <span
          key={member.sessionId}
          aria-hidden="true"
          className={`remote-selection ${AVATAR_TONES[member.color].className}`}
          ref={(node) =>
            node?.style.setProperty("--selection-offset", `${3 + index * 2}px`)
          }
        />
      ))}
      {collapsed ? (
        <button
          type="button"
          className="comment-pin"
          aria-label="展开批注"
          data-tip={authorName || "访客"}
          onPointerDown={(event) => onPress(id, event)}
          onClick={() => onToggle(id)}
        >
          <NoteAvatar
            variant="comment"
            nickname={authorName}
            color={avatarColor}
          />
        </button>
      ) : (
        <>
          <header
            className="comment-heading"
            onPointerDown={(event) => {
              if (!editing) onPress(id, event);
            }}
          >
            <NoteAvatar
              variant="comment"
              nickname={authorName}
              color={avatarColor}
            />
            <span className="comment-author">{authorName || "访客"}</span>
            {!editing && (
              <>
                <button
                  className="quiet-button"
                  type="button"
                  aria-label="折叠批注"
                  data-tip="折叠批注"
                  onPointerDown={(event) => event.stopPropagation()}
                  onClick={() => onToggle(id)}
                >
                  <BoardIcon name="close" size={13} />
                </button>
                <button
                  className="quiet-button"
                  type="button"
                  aria-label="删除批注"
                  data-tip="删除批注"
                  disabled={!canDelete}
                  onPointerDown={(event) => event.stopPropagation()}
                  onClick={() => onDelete(id)}
                >
                  <BoardIcon name="trash" size={13} />
                </button>
              </>
            )}
          </header>
          {editing ? (
            <PlainCollaborativeTextEditor
              controller={undo}
              target={{ root: "comments", id }}
              ariaLabel="编辑批注正文"
              maxCodePoints={TEXT_LIMITS.comment.soft}
              className="comment-body comment-editor"
              onExit={onExit}
              onLimit={onLimit}
            />
          ) : (
            <div
              className="comment-body"
              onPointerDown={(event) => onPress(id, event)}
              onDoubleClick={() => {
                if (canEdit) onEdit(id);
              }}
            >
              {splitMentions(text).map(({ value, mention }, index) =>
                mention ? (
                  <span className="comment-mention" key={index}>
                    {value}
                  </span>
                ) : (
                  <Fragment key={index}>{value}</Fragment>
                ),
              )}
            </div>
          )}
        </>
      )}
    </article>
  );
});

function CommentDraft({
  point,
  canEdit,
  onCommit,
  onCancel,
  onLimit,
}: {
  point: Point;
  canEdit: boolean;
  onCommit(value: string): void;
  onCancel(): void;
  onLimit(): void;
}) {
  const [value, setValue] = useState("");
  const form = useRef<HTMLFormElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const composing = useRef(false);
  const { x, y } = point;
  useLayoutEffect(() => {
    if (form.current) paintPosition(form.current, { x, y });
    input.current?.focus({ preventScroll: true });
  }, [x, y]);

  function limit(value: string): void {
    const text = truncateCodePoints(value, TEXT_LIMITS.comment.soft);
    setValue(text);
    if (text !== value) onLimit();
  }

  function submit(): void {
    if (canEdit && !composing.current && value.trim()) onCommit(value);
  }

  return (
    <form
      ref={form}
      className="canvas-comment comment-draft"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
      onBlur={(event) => {
        if (
          !event.currentTarget.contains(event.relatedTarget) &&
          !input.current?.value.trim()
        ) {
          onCancel();
        }
      }}
    >
      <textarea
        ref={input}
        aria-label="批注草稿"
        className="comment-body comment-editor"
        placeholder="输入批注"
        value={value}
        onChange={(event) => {
          if (composing.current) setValue(event.currentTarget.value);
          else limit(event.currentTarget.value);
        }}
        onCompositionStart={() => {
          composing.current = true;
        }}
        onCompositionEnd={(event) => {
          composing.current = false;
          limit(event.currentTarget.value);
        }}
        onKeyDown={(event) => {
          if (composing.current || event.nativeEvent.isComposing) return;
          if (event.key === "Escape") {
            event.stopPropagation();
            event.preventDefault();
            onCancel();
          } else if (
            (event.ctrlKey || event.metaKey) &&
            event.key === "Enter"
          ) {
            event.preventDefault();
            submit();
          }
        }}
      />
      <div className="comment-draft-actions">
        <button className="quiet-button" type="button" onClick={onCancel}>
          取消
        </button>
        <button
          className="primary-button"
          type="submit"
          disabled={!canEdit || !value.trim()}
        >
          发布批注
        </button>
      </div>
    </form>
  );
}

interface CommentsLayerProps extends CommentEvents {
  comments: readonly NormalizedComment[];
  draft: Point | undefined;
  selectedIds: ReadonlySet<string> | undefined;
  collapsedIds: ReadonlySet<string>;
  editingId: string | undefined;
  canEdit: boolean;
  canDelete: boolean;
  undo: UndoController;
  remoteSelections: ReadonlyMap<string, readonly OnlineMember[]>;
  onDraftCommit(value: string): void;
  onDraftCancel(): void;
}

export function CommentsLayer({
  comments,
  draft,
  selectedIds,
  collapsedIds,
  editingId,
  canEdit,
  canDelete,
  undo,
  remoteSelections,
  onDraftCommit,
  onDraftCancel,
  ...events
}: CommentsLayerProps) {
  return (
    <div className="world-layer-pane layer-comments">
      {comments.map((comment) => (
        <Comment
          {...comment}
          {...events}
          key={comment.id}
          selected={selectedIds?.has(comment.id) ?? false}
          collapsed={collapsedIds.has(comment.id)}
          editing={canEdit && editingId === comment.id}
          canEdit={canEdit}
          canDelete={canDelete}
          undo={undo}
          remoteSelection={remoteSelections.get(comment.id)}
        />
      ))}
      {draft && (
        <CommentDraft
          point={draft}
          canEdit={canEdit}
          onCommit={onDraftCommit}
          onCancel={onDraftCancel}
          onLimit={events.onLimit}
        />
      )}
    </div>
  );
}
