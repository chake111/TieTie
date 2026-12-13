import { TEXT_LIMITS, type NormalizedArrow } from "@tietie/shared";
import type { UndoController } from "../../sync/undo-controller";
import { PlainCollaborativeTextEditor } from "../PlainCollaborativeTextEditor";

export interface LabelsLayerProps {
  arrows: readonly NormalizedArrow[];
  editingArrow: NormalizedArrow | undefined;
  canEdit: boolean;
  undo: UndoController;
  onSelect(id: string, shift?: boolean): boolean;
  onEdit(id: string): void;
  onExit(): void;
  onLimit(): void;
  registerLabel(id: string, node: HTMLDivElement | null): void;
}

export function LabelsLayer({
  arrows,
  editingArrow,
  canEdit,
  undo,
  onSelect,
  onEdit,
  onExit,
  onLimit,
  registerLabel,
}: LabelsLayerProps) {
  return (
    <div className="world-layer-pane layer-labels">
      {arrows.map((arrow) => {
        const editing =
          canEdit &&
          editingArrow &&
          editingArrow.fromId === arrow.fromId &&
          editingArrow.toId === arrow.toId;
        if (!editing && !arrow.label.trim()) return null;
        return (
          <div
            key={`${arrow.fromId}:${arrow.toId}`}
            className={`arrow-label-anchor tone-arrow-${arrow.color}`}
            ref={(node) => {
              registerLabel(arrow.id, node);
            }}
          >
            {editing ? (
              <PlainCollaborativeTextEditor
                controller={undo}
                target={{ root: "arrows", id: editingArrow.id }}
                ariaLabel="编辑连线标签"
                className="arrow-label arrow-label-editor"
                maxCodePoints={TEXT_LIMITS.arrowLabel}
                multiline={false}
                onExit={onExit}
                onLimit={onLimit}
              />
            ) : (
              <button
                type="button"
                className="arrow-label"
                onPointerDown={(event) => {
                  if (event.button === 0 && onSelect(arrow.id, event.shiftKey))
                    event.stopPropagation();
                }}
                onDoubleClick={() => {
                  if (canEdit) onEdit(arrow.id);
                }}
                onKeyDown={(event) => {
                  if (canEdit && event.key === "Enter") {
                    event.preventDefault();
                    onEdit(arrow.id);
                  }
                }}
              >
                {arrow.label}
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}
