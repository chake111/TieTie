import type { ReactNode } from "react";
import {
  CARD_TONES,
  STROKE_TONES,
  ZONE_TONES,
  type FontSize,
  type ShapeColor,
  type StrokeColor,
  type ZoneColor,
} from "@tietie/shared";

export const SHAPE_SWATCHES = Object.entries(CARD_TONES).map(([id, tone]) => ({
  id: id as ShapeColor,
  ...tone,
}));
export const STICKY_SWATCHES = SHAPE_SWATCHES.filter(
  ({ id }) => id !== "white",
);
export const ZONE_SWATCHES = Object.entries(ZONE_TONES).map(([id, tone]) => ({
  id: id as ZoneColor,
  ...tone,
}));
export const STROKE_SWATCHES = Object.entries(STROKE_TONES).map(
  ([id, tone]) => ({
    id: id as StrokeColor,
    label: tone.label,
    className: `tone-arrow-${id}`,
  }),
);

const fontChoices = [
  { size: "sm", label: "小字号", className: "fs-sm" },
  { size: "md", label: "中字号", className: "fs-md" },
  { size: "lg", label: "大字号", className: "fs-lg" },
] as const;

export function QuickActionBar<Color extends string>({
  label,
  swatches,
  color,
  font,
  onColor,
  onDelete,
  onDuplicate,
  canEdit,
  canDelete,
  children,
}: {
  label: string;
  swatches: readonly { id: Color; label: string; className: string }[];
  color: string;
  font?: { size: FontSize; onChange(size: FontSize): void };
  onColor(value: Color): void;
  onDelete(): void;
  onDuplicate?(): void;
  canEdit: boolean;
  canDelete: boolean;
  children?: ReactNode;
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
      {font && (
        <div className="font-controls" role="group" aria-label="正文字号">
          {fontChoices.map(({ size, label, className }) => (
            <button
              key={size}
              type="button"
              className={`font-choice ${className}`}
              aria-label={label}
              title={label}
              aria-pressed={font.size === size}
              disabled={!canEdit}
              onClick={() => font.onChange(size)}
            >
              字
            </button>
          ))}
        </div>
      )}
      {children}
      <span className="tool-divider" aria-hidden="true" />
      {onDuplicate && (
        <button
          className="quiet-button"
          type="button"
          disabled={!canEdit}
          onClick={onDuplicate}
        >
          复制
        </button>
      )}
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
