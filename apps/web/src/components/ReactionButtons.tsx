import { useEffect, useRef, useState, type ReactNode } from "react";
import { BoardIcon } from "./BoardIcon";
import { REACTION_EMOJIS, type ReactionEmoji } from "@tietie/shared";
import type { ElementReactions } from "../sync/reactions-index";

function ReactionPicker({
  canEdit,
  children,
}: {
  canEdit: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    function dismiss(event: Event) {
      if (event.target instanceof Node && !root.current?.contains(event.target))
        setOpen(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.stopPropagation();
        setOpen(false);
        trigger.current?.focus();
      }
    }
    document.addEventListener("pointerdown", dismiss, true);
    document.addEventListener("focusin", dismiss, true);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", dismiss, true);
      document.removeEventListener("focusin", dismiss, true);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [open]);
  return (
    <div ref={root}>
      <button
        ref={trigger}
        className="action-icon"
        type="button"
        data-tip="贴表情回应"
        aria-label="贴表情回应"
        aria-expanded={open}
        disabled={!canEdit}
        onClick={() => setOpen(!open)}
      >
        <BoardIcon name="smile" size={16} />
      </button>
      {open && (
        <div
          onClick={() => {
            setOpen(false);
            trigger.current?.focus();
          }}
        >
          {children}
        </div>
      )}
    </div>
  );
}

export function ReactionButtons({
  votes,
  clientId,
  compact = false,
  canEdit,
  onReact,
}: {
  votes: ElementReactions | undefined;
  clientId: string;
  compact?: boolean;
  canEdit: boolean;
  onReact(emoji: ReactionEmoji): void;
}) {
  if (compact && !votes?.size) return null;
  const choices = (
    <div
      className={compact ? "reaction-pills" : "reaction-picker"}
      role="group"
      aria-label="表情回应"
      onPointerDown={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
    >
      {REACTION_EMOJIS.map((emoji) => {
        const people = votes?.get(emoji);
        if (compact && !people?.size) return null;
        return (
          <button
            key={emoji}
            type="button"
            className={compact ? "reaction-pill" : "reaction-choice"}
            aria-label={`回应 ${emoji}`}
            aria-pressed={people?.has(clientId) ?? false}
            disabled={!canEdit}
            onClick={() => onReact(emoji)}
          >
            <span aria-hidden="true">{emoji}</span>
            {compact && <span>{people?.size}</span>}
          </button>
        );
      })}
    </div>
  );
  return compact ? (
    choices
  ) : (
    <ReactionPicker canEdit={canEdit}>{choices}</ReactionPicker>
  );
}
