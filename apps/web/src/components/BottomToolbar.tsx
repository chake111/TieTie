import { useStore } from "zustand";
import type { RoomUiStore, Tool } from "../store/ui-store";

const tools = [
  { id: "select", label: "选择", key: "V", icon: "↖" },
  { id: "hand", label: "抓手", key: "H", icon: "✋" },
  { id: "note", label: "便签", key: "N", icon: "▣" },
  { id: "rect", label: "矩形", key: "R", icon: "□" },
  { id: "circle", label: "圆形", key: "O", icon: "○" },
  { id: "zone", label: "分区", key: "F", icon: "▭" },
  { id: "arrow", label: "连线", key: "L", icon: "↗" },
] as const satisfies readonly {
  id: Tool;
  label: string;
  key: string;
  icon: string;
}[];

export function BottomToolbar({
  ui,
  canEdit,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
}: {
  ui: RoomUiStore;
  canEdit: boolean;
  canUndo: boolean;
  canRedo: boolean;
  onUndo(): void;
  onRedo(): void;
}) {
  const current = useStore(ui, (state) => state.tool);
  return (
    <div className="bottom-toolbar" role="toolbar" aria-label="白板工具">
      {tools.map(({ id, label, key, icon }) => (
        <button
          type="button"
          key={id}
          aria-pressed={id === current}
          aria-keyshortcuts={key}
          title={`${label} (${key})`}
          disabled={!canEdit && id !== "select" && id !== "hand"}
          onClick={() => ui.setState({ tool: id, arrowStart: undefined })}
        >
          <span className="tool-icon" aria-hidden="true">
            {icon}
          </span>
          <span>{label}</span>
        </button>
      ))}
      <span className="tool-divider" aria-hidden="true" />
      <button
        type="button"
        className="history-button"
        aria-label="撤销"
        disabled={!canEdit || !canUndo}
        onClick={onUndo}
      >
        ↶
      </button>
      <button
        type="button"
        className="history-button"
        aria-label="重做"
        disabled={!canEdit || !canRedo}
        onClick={onRedo}
      >
        ↷
      </button>
    </div>
  );
}
