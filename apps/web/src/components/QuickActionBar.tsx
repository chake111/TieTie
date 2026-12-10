import {
  CARD_TONES,
  STICKY_COLORS,
  ZONE_TONES,
  type ZoneColor,
} from "@tietie/shared";

export const STICKY_SWATCHES = STICKY_COLORS.map((id) => ({
  id,
  // eslint-disable-next-line security/detect-object-injection -- id is from the static sticky palette.
  ...CARD_TONES[id],
}));
export const ZONE_SWATCHES = Object.entries(ZONE_TONES).map(([id, tone]) => ({
  id: id as ZoneColor,
  ...tone,
}));

export function QuickActionBar<Color extends string>({
  label,
  swatches,
  color,
  onColor,
  onDelete,
  canEdit,
  canDelete,
}: {
  label: string;
  swatches: readonly { id: Color; label: string; className: string }[];
  color: string;
  onColor(value: Color): void;
  onDelete(): void;
  canEdit: boolean;
  canDelete: boolean;
}) {
  return (
    <div className="quick-action-bar" role="toolbar" aria-label={label}>
      {swatches.map((tone) => (
        <button
          key={tone.id}
          type="button"
          className={`color-swatch ${tone.className}`}
          aria-label={tone.label}
          title={tone.label}
          aria-pressed={tone.id === color}
          disabled={!canEdit}
          onClick={() => onColor(tone.id)}
        />
      ))}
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
