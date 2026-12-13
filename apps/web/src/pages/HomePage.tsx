import { useEffect, useMemo, useState } from "react";
import { useStore } from "zustand";
import { BoardLibrary } from "../components/BoardLibrary";
import { BoardIcon } from "../components/BoardIcon";
import { Brand } from "../components/Brand";
import { Participants } from "../components/Participants";
import { CreateRoomButton } from "../components/CreateRoomButton";
import { identityStore, renameIdentity } from "../store/identity-store";
import {
  retentionNotice,
  roomIdFromInput,
  roomStorageNotice,
} from "./room-links";

export function HomePage({ navigate }: { navigate(path: string): void }) {
  const [input, setInput] = useState("");
  const [error, setError] = useState("");
  const [storageNotice, setStorageNotice] = useState<string>();
  const [retention, setRetention] =
    useState<ReturnType<typeof retentionNotice>>();
  const identity = useStore(identityStore, (state) => state.identity);
  const recent = useStore(identityStore, (state) => state.recentRooms);

  const query = input.trim().toLocaleLowerCase();
  const parsedId = roomIdFromInput(input, window.location.origin);
  // A local title can also match the ID alphabet. Don't send that name to
  // the server when the visitor meant to reopen a board by title.
  const matches = useMemo(
    () =>
      query && !query.includes("://")
        ? recent.filter((room) =>
            parsedId
              ? room.title.toLocaleLowerCase() === query
              : room.title.toLocaleLowerCase().includes(query),
          )
        : undefined,
    [query, parsedId, recent],
  );
  const id = matches?.length ? undefined : parsedId;
  const exact = matches?.filter(
    (room) => room.title.toLocaleLowerCase() === query,
  );
  const results = id ? undefined : exact?.length ? exact : matches;

  function openRoom() {
    if (id) {
      navigate(`/r/${id}`);
      return;
    }
    if (results?.length === 1) {
      navigate(`/r/${results[0]!.roomId}`);
      return;
    }
    if (results?.length) {
      document.querySelector<HTMLAnchorElement>(".recent-grid a")?.focus();
      return;
    }
    setError(
      query && matches
        ? "未找到白板，请粘贴本站的白板链接。"
        : "请粘贴本站的白板链接。",
    );
  }

  useEffect(() => {
    const request = new AbortController();
    void (async () => {
      try {
        const response = await fetch("/api/config", { signal: request.signal });
        if (!response.ok) return;
        const config: unknown = await response.json();
        if (!request.signal.aborted) {
          setStorageNotice(roomStorageNotice(config));
          setRetention(retentionNotice(config));
        }
      } catch {
        // Joining and creating remain available when configuration is unavailable.
      }
    })();
    return () => request.abort();
  }, []);

  return (
    <div
      className={
        recent.length ? "landing sky-home" : "landing sky-home first-visit"
      }
    >
      <header className="landing-header">
        <Brand />
        {retention && (
          <>
            <button
              className="retention-button"
              type="button"
              popoverTarget="retention-info"
              aria-label={
                retention.label === "保存期限"
                  ? retention.label
                  : "保存期限，" + retention.label
              }
            >
              <span>{retention.label}</span>
              <span>保存期限</span>
            </button>
            <p id="retention-info" popover="auto">
              {retention.text}
            </p>
          </>
        )}
        <Participants home identity={identity} onNickname={renameIdentity} />
      </header>
      <main className="home-content">
        <div className="sky-scene">
          <div className="home-start">
            <img
              className="home-post"
              src="/assets/postbox.svg"
              alt=""
              width="400"
              height="300"
            />
            <div className="home-actions">
              <h1>
                今天，想<span>贴点什么</span>？
              </h1>
              <CreateRoomButton navigate={navigate} />
              <form
                className="join-room"
                onSubmit={(event) => {
                  event.preventDefault();
                  openRoom();
                }}
              >
                <BoardIcon name="search" size={18} />
                <input
                  id="join-room"
                  aria-label="白板链接或房间 ID，或最近访问的名称"
                  placeholder={
                    recent.length
                      ? "搜索白板名称或粘贴邀请链接"
                      : "粘贴邀请链接"
                  }
                  aria-invalid={!!error}
                  aria-describedby={error ? "join-error" : undefined}
                  autoComplete="off"
                  spellCheck={false}
                  value={input}
                  onKeyDown={(event) => {
                    if (
                      event.key === "Escape" &&
                      !event.nativeEvent.isComposing
                    ) {
                      setInput("");
                      setError("");
                    }
                  }}
                  onChange={(event) => {
                    setInput(event.currentTarget.value);
                    setError("");
                  }}
                />
                {input && (
                  <button
                    type="button"
                    aria-label="清空"
                    className="action-icon"
                    onClick={() => {
                      setInput("");
                      setError("");
                      document.getElementById("join-room")?.focus();
                    }}
                  >
                    <BoardIcon name="close" size={15} />
                  </button>
                )}
                <button className="open-room" type="submit">
                  {id
                    ? "加入房间"
                    : results && results.length > 1
                      ? "选择白板"
                      : "打开"}
                </button>
              </form>
              {error && (
                <p className="landing-error" id="join-error" role="alert">
                  {error}
                </p>
              )}
              {storageNotice && (
                <p className="home-storage-notice">{storageNotice}</p>
              )}
            </div>
            <img
              className="home-drawing"
              src="/assets/together.svg"
              width="560"
              height="390"
              alt=""
            />
          </div>
        </div>
        {recent.length > 0 && (
          <BoardLibrary query={query} recent={recent} matches={results} />
        )}
      </main>
    </div>
  );
}
