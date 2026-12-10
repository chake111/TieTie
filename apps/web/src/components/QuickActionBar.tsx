import {
  CARD_TONES,
  STICKY_COLORS,
  type ShapeColor,
  type StickyColor,
} from "@tietie/shared";

export function QuickActionBar({
  color,
  onColor,
  onDelete,
  canEdit,
  canDelete,
}: {
  color: ShapeColor;
  onColor(value: StickyColor): void;
  onDelete(): void;
  canEdit: boolean;
  canDelete: boolean;
}) {
  return (
    <div className="quick-action-bar" role="toolbar" aria-label="便签操作">
      {STICKY_COLORS.map((value) => {
        // eslint-disable-next-line security/detect-object-injection -- value comes from the static sticky color list.
        const tone = CARD_TONES[value];
        return (
          <button
            key={value}
            type="button"
            className={`color-swatch ${tone.className}`}
            aria-label={tone.label}
            title={tone.label}
            aria-pressed={value === color}
            disabled={!canEdit}
            onClick={() => onColor(value)}
          />
        );
      })}
      <span className="tool-divider" aria-hidden="true" />
      <button
        type="button"
        className="quiet-button note-delete"
        onClick={onDelete}
        disabled={!canDelete}
      >
        删除
      </button>
    </div>
  );
}
