import type { MouseEvent, ReactNode } from "react";
import {
  CARD_TONES,
  NOTE_FONTS,
  type NoteFont,
  STROKE_TONES,
  ZONE_TONES,
  type FontSize,
  type ShapeColor,
  type StrokeColor,
  type ZoneColor,
} from "@tietie/shared";
import { BoardIcon } from "./BoardIcon";
import { positionQuickActions } from "./position-quick-actions";

export const SHAPE_SWATCHES = Object.entries(CARD_TONES).map(([id, tone]) => ({
  id: id as ShapeColor,
  ...tone,
}));
export const STICKY_SWATCHES = SHAPE_SWATCHES.flatMap(({ id, ...tone }) =>
  id === "white" ? [] : [{ id, ...tone }],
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
  { size: "sm", label: "小" },
  { size: "md", label: "中" },
  { size: "lg", label: "大" },
] as const;

function keepEditorFocus(event: MouseEvent<HTMLButtonElement>) {
  if (
    document.activeElement instanceof HTMLElement &&
    document.activeElement.isContentEditable
  ) {
    event.preventDefault();
  }
}

interface SwatchProps<Color extends string> {
  swatches: readonly { id: Color; label: string; className: string }[];
  color: string;
  canEdit: boolean;
  onColor(value: Color): void;
}

export function Swatches<Color extends string>({
  swatches,
  color,
  canEdit,
  onColor,
}: SwatchProps<Color>) {
  return (
    <div className="color-swatches">
      {swatches.map((tone) => (
        <button
          key={tone.id}
          type="button"
          className={`color-swatch ${tone.className}`}
          aria-label={tone.label}
          data-tip={tone.label}
          aria-pressed={tone.id === color}
          disabled={!canEdit}
          onMouseDown={keepEditorFocus}
          onClick={() => onColor(tone.id)}
        />
      ))}
    </div>
  );
}

type FontControl = {
  family?: { value: NoteFont; change(font: NoteFont): void };
  size: FontSize;
  onChange(size: FontSize): void;
};
export function FontPicker({
  font,
  canEdit,
}: {
  font: FontControl;
  canEdit: boolean;
}) {
  return (
    <>
      <div className="font-controls" role="group" aria-label="正文字号">
        {fontChoices.map(({ size, label }) => (
          <button
            key={size}
            type="button"
            className="font-choice"
            aria-label={label + "字号"}
            data-tip={label + "字号"}
            aria-pressed={font.size === size}
            disabled={!canEdit}
            onMouseDown={keepEditorFocus}
            onClick={() => font.onChange(size)}
          >
            {label}
          </button>
        ))}
      </div>{" "}
      {font.family && (
        <>
          <span className="font-caption">字体</span>
          <div className="typeface-list" role="group" aria-label="便签字体">
            {Object.entries(NOTE_FONTS).map(([value, label]) => (
              <button
                type="button"
                className={"typeface-" + value}
                key={value}
                aria-pressed={font.family?.value === value}
                data-tip={value === "hand" ? "手写楷体" : label}
                disabled={!canEdit}
                onMouseDown={keepEditorFocus}
                onClick={() => font.family?.change(value as NoteFont)}
              >
                {label}
              </button>
            ))}
          </div>
        </>
      )}
    </>
  );
}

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
}: SwatchProps<Color> & {
  label: string;
  font?: FontControl;
  onDelete(): void;
  onDuplicate?(): void;
  canDelete: boolean;
  children?: ReactNode;
}) {
  return (
    <div
      ref={positionQuickActions}
      className="quick-action-bar property-panel"
      role="toolbar"
      aria-label={label}
    >
      <strong className="panel-name">{label}</strong>
      <span className="panel-label">颜色</span>
      <Swatches
        swatches={swatches}
        color={color}
        canEdit={canEdit}
        onColor={onColor}
      />
      {font && (
        <>
          <span className="tool-divider" aria-hidden="true" />
          <span className="font-caption" aria-hidden="true">
            字号
          </span>
          <FontPicker font={font} canEdit={canEdit} />
        </>
      )}
      <span className="tool-divider" aria-hidden="true" />
      {children}
      {onDuplicate && (
        <button
          className="action-icon"
          type="button"
          aria-label="复制"
          data-tip="复制副本"
          disabled={!canEdit}
          onClick={onDuplicate}
        >
          <BoardIcon name="copy" size={15} />
        </button>
      )}
      <button
        type="button"
        className="action-icon note-delete"
        aria-label="删除"
        data-tip="删除 (Delete)"
        onClick={onDelete}
        disabled={!canDelete}
      >
        <BoardIcon name="trash" size={15} />
      </button>
    </div>
  );
}
