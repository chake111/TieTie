import { TEXT_LIMITS } from "@tietie/shared";
import { PlainCollaborativeTextEditor } from "../canvas/PlainCollaborativeTextEditor";
import type { SyncStatus } from "../sync/sync-client";
import type { UndoController } from "../sync/undo-controller";
import { Brand } from "./Brand";

interface TopBarProps {
  title: string;
  undo?: UndoController;
  status?: SyncStatus;
  editing: boolean;
  canEdit: boolean;
  onEdit(): void;
  onExit(): void;
  onLimit(): void;
  onInvite(): void;
}

function statusText(status: SyncStatus | undefined): string {
  if (status?.state === "CONNECTED") return "在线";
  if (status?.state === "REJECTED") return "连接中断";
  if (
    status?.state === "OFFLINE" ||
    status?.issue === "NETWORK_INTERRUPTED" ||
    status?.issue === "SERVER_SHUTDOWN"
  )
    return "离线";
  return "连接中";
}

export function TopBar({
  title,
  undo,
  status,
  editing,
  canEdit,
  onEdit,
  onExit,
  onLimit,
  onInvite,
}: TopBarProps) {
  return (
    <header className="room-topbar">
      <div className="room-heading">
        <Brand />
        <span className="room-divider" aria-hidden="true" />
        {editing && undo ? (
          <PlainCollaborativeTextEditor
            controller={undo}
            target={{ root: "meta" }}
            maxCodePoints={TEXT_LIMITS.title}
            ariaLabel="编辑白板标题"
            className="board-title board-title-editor"
            multiline={false}
            onExit={onExit}
            onLimit={onLimit}
          />
        ) : (
          <button
            type="button"
            className="board-title"
            title={title}
            aria-label="编辑白板标题"
            onClick={onEdit}
            disabled={!canEdit}
          >
            {title}
          </button>
        )}
      </div>
      <div className="room-topbar-actions">
        <span
          role="status"
          className={`connection-status connection-${status?.state.toLowerCase() ?? "connecting"}`}
        >
          <span className="connection-dot" aria-hidden="true" />
          {statusText(status)}
        </span>
        <button
          type="button"
          className="primary-button invite-button"
          onClick={onInvite}
        >
          邀请协作
        </button>
      </div>
    </header>
  );
}
