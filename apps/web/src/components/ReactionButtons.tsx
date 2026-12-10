import { REACTION_EMOJIS, type ReactionEmoji } from "@tietie/shared";
import type { ElementReactions } from "../sync/reactions-index";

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
  return (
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
}
