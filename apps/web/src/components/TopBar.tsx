import { useState } from "react";
import {
  AVATAR_TONES,
  sanitizeNickname,
  TEXT_LIMITS,
  type AvatarColor,
} from "@tietie/shared";
import { PlainCollaborativeTextEditor } from "../canvas/PlainCollaborativeTextEditor";
import type { Identity } from "../store/identity-store";
import type { OnlineMember } from "../sync/awareness";
import type { SyncStatus } from "../sync/sync-client";
import type { UndoController } from "../sync/undo-controller";
import { Brand } from "./Brand";

interface TopBarProps {
  title: string;
  expiry?: string;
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

function Avatar({ nickname, color }: { nickname: string; color: AvatarColor }) {
  // eslint-disable-next-line security/detect-object-injection -- color is a normalized avatar token.
  const tone = AVATAR_TONES[color];
  return (
    <span
      role="img"
      aria-label={nickname}
      title={nickname}
      className={`member-avatar ${tone.className}`}
    >
      {Array.from(nickname)[0]}
    </span>
  );
}

function Participants({
  identity,
  members,
  onNickname,
}: Pick<TopBarProps, "identity" | "members" | "onNickname">) {
  const [draft, setDraft] = useState<string>();
  const visiblePeers = members.slice(0, 3);
  const extra = members.slice(3);
  return (
    <div className="member-controls">
      <div className="member-list" role="group" aria-label="在线成员">
        <button
          type="button"
          className="member-edit-button"
          aria-label="修改访客昵称"
          aria-expanded={draft !== undefined}
          onClick={() =>
            setDraft(draft === undefined ? identity.nickname : undefined)
          }
        >
          <Avatar {...identity} />
        </button>
        {visiblePeers.map((member) => (
          <Avatar key={member.sessionId} {...member} />
        ))}
        {extra.length > 0 && (
          <details className="extra-members">
            <summary className="member-avatar extra-members-toggle">
              +{extra.length}
            </summary>
            <ul>
              {extra.map((member) => (
                <li key={member.sessionId}>
                  <Avatar {...member} />
                  {member.nickname}
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
      {draft !== undefined && (
        <form
          className="nickname-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (sanitizeNickname(draft)) {
              onNickname(draft);
              setDraft(undefined);
            }
          }}
        >
          <label htmlFor="visitor-name">访客昵称</label>
          <input
            id="visitor-name"
            value={draft}
            onChange={(event) => setDraft(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") setDraft(undefined);
            }}
          />
          <button
            className="primary-button"
            type="submit"
            disabled={!sanitizeNickname(draft)}
          >
            保存昵称
          </button>
        </form>
      )}
    </div>
  );
}

export function TopBar({
  title,
  expiry,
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
  return (
    <header className="room-topbar">
      <div className="room-heading">
        <Brand returnHome />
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
          {expiry && (
            <small className="room-expiry" title={expiry}>
              {expiry}
            </small>
          )}
        </div>
      </div>
      <div className="room-topbar-actions">
        <Participants
          identity={identity}
          members={members}
          onNickname={onNickname}
        />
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
