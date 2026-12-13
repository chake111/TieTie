import {
  memo,
  useCallback,
  useLayoutEffect,
  useRef,
  type PointerEvent,
} from "react";
import { TEXT_LIMITS, ZONE_TONES, type NormalizedZone } from "@tietie/shared";
import type { UndoController } from "../../sync/undo-controller";
import { PlainCollaborativeTextEditor } from "../PlainCollaborativeTextEditor";
import { corners, type Box, type Corner } from "../actions";

export function paintZone(element: HTMLElement, { x, y, w, h }: Box): void {
  element.style.transform = `translate(${x}px, ${y}px)`;
  element.style.width = `${w}px`;
  element.style.height = `${h}px`;
}

interface ZoneEvents {
  onRegister(id: string, node: HTMLElement | null): void;
  onPress(id: string, event: PointerEvent<HTMLElement>, corner?: Corner): void;
  onEdit(id: string): void;
  onExit(): void;
  onLimit(): void;
}

interface ZoneProps extends NormalizedZone, ZoneEvents {
  selected: boolean;
  editing: boolean;
  canEdit: boolean;
  undo: UndoController;
}

const Zone = memo(function Zone({
  id,
  x,
  y,
  w,
  h,
  title,
  color,
  selected,
  editing,
  canEdit,
  undo,
  onRegister,
  onPress,
  onEdit,
  onExit,
  onLimit,
}: ZoneProps) {
  const element = useRef<HTMLElement | null>(null);
  const register = useCallback(
    (node: HTMLElement | null) => {
      element.current = node;
      onRegister(id, node);
    },
    [id, onRegister],
  );
  useLayoutEffect(() => {
    if (element.current) paintZone(element.current, { x, y, w, h });
  }, [x, y, w, h]);

  // eslint-disable-next-line security/detect-object-injection -- color is a normalized zone token.
  const tone = ZONE_TONES[color];
  return (
    <section
      ref={register}
      aria-label="背景分区"
      data-editable={canEdit || undefined}
      className={`canvas-zone ${tone.className}${selected ? " is-selected" : ""}`}
    >
      {["top", "right", "bottom", "left"].map((side) => (
        <span
          key={side}
          aria-hidden="true"
          className={`zone-edge zone-edge-${side}`}
          onPointerDown={(event) => onPress(id, event)}
        />
      ))}
      {editing ? (
        <PlainCollaborativeTextEditor
          controller={undo}
          target={{ root: "zones", id }}
          ariaLabel="编辑分区标题"
          maxCodePoints={TEXT_LIMITS.zoneTitle}
          multiline={false}
          className="zone-title zone-title-editor"
          onExit={onExit}
          onLimit={onLimit}
        />
      ) : (
        <button
          type="button"
          aria-label="分区标题"
          aria-description={canEdit ? "拖动标题或边框，只移动背景" : undefined}
          data-tip={canEdit ? "双击编辑标题，拖动只移动背景" : undefined}
          className="zone-title"
          onPointerDown={(event) => onPress(id, event)}
          onDoubleClick={() => {
            if (canEdit) onEdit(id);
          }}
          onKeyDown={(event) => {
            if (canEdit && event.key === "Enter") {
              event.preventDefault();
              onEdit(id);
            }
          }}
        >
          <span>{title}</span>
        </button>
      )}
      {selected &&
        !editing &&
        canEdit &&
        corners.map(({ corner, label }) => (
          <button
            key={corner}
            type="button"
            className={`object-handle object-handle-${corner}`}
            aria-label={`缩放分区${label}`}
            onPointerDown={(event) => onPress(id, event, corner)}
          />
        ))}
    </section>
  );
});

interface ZonesLayerProps extends ZoneEvents {
  zones: readonly NormalizedZone[];
  selectedId: string | undefined;
  editingId: string | undefined;
  canEdit: boolean;
  undo: UndoController;
}

export function ZonesLayer({
  zones,
  selectedId,
  editingId,
  canEdit,
  undo,
  ...events
}: ZonesLayerProps) {
  return (
    <div className="world-layer-pane layer-zones">
      {zones.map((zone) => (
        <Zone
          key={zone.id}
          {...zone}
          {...events}
          selected={zone.id === selectedId}
          editing={canEdit && zone.id === editingId}
          canEdit={canEdit}
          undo={undo}
        />
      ))}
    </div>
  );
}
