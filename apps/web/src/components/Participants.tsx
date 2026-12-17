import { useLayoutEffect, useRef, useState } from "react";
import { sanitizeNickname } from "@tietie/shared";
import type { Identity } from "../store/identity-store";
import type { OnlineMember } from "../sync/awareness";
import { BoardIcon } from "./BoardIcon";
import { NoteAvatar } from "./NoteAvatar";
import { usePanelDismiss } from "./usePanelDismiss";

export function Participants({
  identity,
  members = [],
  home = false,
  onNickname,
}: {
  identity: Identity;
  members?: readonly OnlineMember[];
  onNickname(value: string): void;
  home?: boolean;
}) {
  const [panel, setPanel] = useState<"members" | "nickname">();
  const [draft, setDraft] = useState("");
  const nickname = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    if (panel === "nickname") {
      input.current?.focus({ preventScroll: true });
      input.current?.select();
    }
  }, [panel]);
  const more = useRef<HTMLButtonElement>(null);
  const root = usePanelDismiss(!!panel, (escape) => {
    if (escape?.isComposing) return;
    setPanel(undefined);
    if (escape) {
      escape.stopPropagation();
      (panel === "members" ? more : nickname).current?.focus({
        preventScroll: true,
      });
    }
  });
  const visiblePeers = members.slice(0, 3);
  const extra = members.slice(3);
  if (panel === "members" && extra.length === 0) setPanel(undefined);
  return (
    <div className="member-controls" ref={root}>
      <div
        className="member-list"
        role="group"
        aria-label={home ? "我的昵称" : "在线成员"}
      >
        <button
          type="button"
          className="member-edit-button"
          aria-label="修改访客昵称"
          ref={nickname}
          data-tip="修改访客昵称"
          aria-expanded={panel === "nickname"}
          onClick={() => {
            setDraft(identity.nickname);
            setPanel(panel === "nickname" ? undefined : "nickname");
          }}
        >
          <NoteAvatar {...identity} />
          {home && (
            <>
              <span className="profile-name">{identity.nickname}</span>
              <BoardIcon name="edit" size={14} />
            </>
          )}
        </button>
        {visiblePeers.map((member) => (
          <NoteAvatar key={member.sessionId} {...member} />
        ))}
        {extra.length > 0 && (
          <div className="extra-members">
            <button
              type="button"
              className="member-avatar extra-members-toggle"
              ref={more}
              aria-label="更多在线成员"
              aria-expanded={panel === "members"}
              onClick={() =>
                setPanel(panel === "members" ? undefined : "members")
              }
            >
              +{extra.length}
            </button>
            <ul
              className="extra-members-list"
              hidden={panel !== "members"}
              inert={panel !== "members"}
            >
              {extra.map((member) => (
                <li key={member.sessionId}>
                  <NoteAvatar {...member} />
                  {member.nickname}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
      <form
        hidden={panel !== "nickname"}
        inert={panel !== "nickname"}
        className="nickname-form"
        onMouseDown={(event) => {
          if (event.target === event.currentTarget) event.preventDefault();
        }}
        onSubmit={(event) => {
          event.preventDefault();
          if (sanitizeNickname(draft)) {
            onNickname(draft);
            setPanel(undefined);
            nickname.current?.focus({ preventScroll: true });
          }
        }}
      >
        <label htmlFor="visitor-name">访客昵称</label>
        <input
          id="visitor-name"
          ref={input}
          value={draft}
          onChange={(event) => setDraft(event.currentTarget.value)}
        />
        <button
          className="primary-button"
          type="submit"
          disabled={!sanitizeNickname(draft)}
        >
          保存昵称
        </button>
      </form>
    </div>
  );
}
