import { TEXT_LIMITS } from "@tietie/shared";
import { useCallback, useRef, useState } from "react";
import { Participants } from "./Participants";
import { PlainCollaborativeTextEditor } from "../canvas/PlainCollaborativeTextEditor";
import type { Identity } from "../store/identity-store";
import type { OnlineMember } from "../sync/awareness";
import type { SyncStatus } from "../sync/sync-client";
import type { UndoController } from "../sync/undo-controller";
import { BrandMark } from "./Brand";
import { BoardIcon } from "./BoardIcon";

interface TopBarProps {
  title: string;
  identity: Identity;
  members: readonly OnlineMember[];
  onNickname(value: string): void;
  undo?: UndoController;
  status?: SyncStatus;
  editing: boolean;
  canEdit: boolean;
  onEdit(): void;
  onExit(): void;
  onLimit(): void;
  onInvite(button: HTMLButtonElement): void;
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

function SyncLabel() {
  const [waiting, setWaiting] = useState(false);
  const delayLabel = useCallback(() => {
    const timer = window.setTimeout(() => setWaiting(true), 450);
    return () => window.clearTimeout(timer);
  }, []);
  return waiting ? (
    <span>同步中</span>
  ) : (
    <span ref={delayLabel} className="sr-only">
      在线
    </span>
  );
}

export function TopBar({
  title,
  identity,
  members,
  onNickname,
  undo,
  status,
  editing,
  canEdit,
  onEdit,
  onExit,
  onLimit,
  onInvite,
}: TopBarProps) {
  const restoreTitleFocus = useRef(false);
  return (
    <header className="room-topbar">
      <div className="room-heading">
        <a
          className="board-back"
          href="/"
          aria-label="返回入口页"
          data-tip="返回入口页"
        >
          <BrandMark />
          <span className="wordmark">TieTie</span>
        </a>
        <span className="room-divider" aria-hidden="true" />
        <div className="room-title-group">
          {editing && undo ? (
            <PlainCollaborativeTextEditor
              controller={undo}
              target={{ root: "meta" }}
              maxCodePoints={TEXT_LIMITS.title}
              ariaLabel="编辑白板标题"
              className="board-title board-title-editor"
              multiline={false}
              onExit={(reason) => {
                restoreTitleFocus.current = reason === "done";
                onExit();
              }}
              onLimit={onLimit}
            />
          ) : (
            <button
              type="button"
              ref={(button) => {
                if (button && restoreTitleFocus.current) {
                  restoreTitleFocus.current = false;
                  button.focus({ preventScroll: true });
                }
              }}
              className="board-title"
              data-tip={title}
              aria-label="编辑白板标题"
              onClick={onEdit}
              disabled={!canEdit}
            >
              <span>{title}</span>
              <BoardIcon name="edit" size={14} />
            </button>
          )}
        </div>
      </div>
      <div className="room-topbar-actions">
        <Participants
          identity={identity}
          members={members}
          onNickname={onNickname}
        />
        <span className="room-divider" aria-hidden="true" />
        <span
          role="status"
          className={`connection-status connection-${status?.state.toLowerCase() ?? "connecting"}`}
        >
          {status?.state !== "CONNECTED" && (
            <span className="connection-dot" aria-hidden="true" />
          )}
          {status?.state === "CONNECTED" &&
          status.hasLoadedSnapshot &&
          status.hasUnsyncedChanges ? (
            <SyncLabel />
          ) : status?.state === "CONNECTED" ? (
            <span className="sr-only">在线，已同步</span>
          ) : (
            statusText(status)
          )}
        </span>
        <button
          type="button"
          className="primary-button invite-button"
          aria-label="邀请协作"
          data-tip="复制链接邀请协作"
          onClick={(event) => onInvite(event.currentTarget)}
        >
          <BoardIcon name="link" size={14} />
          <span>邀请协作</span>
        </button>
      </div>
    </header>
  );
}
