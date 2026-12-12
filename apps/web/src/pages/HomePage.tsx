import { useEffect, useState } from "react";
import { useStore } from "zustand";
import { Brand } from "../components/Brand";
import { CreateRoomButton } from "../components/CreateRoomButton";
import { forgetRoom, identityStore } from "../store/identity-store";
import { roomIdFromInput, roomStorageNotice } from "./room-links";

const dateFormat = new Intl.DateTimeFormat("zh-CN", {
  dateStyle: "medium",
  timeStyle: "short",
});

export function HomePage({ navigate }: { navigate(path: string): void }) {
  const [input, setInput] = useState("");
  const [error, setError] = useState("");
  const [storageNotice, setStorageNotice] = useState<string>();
  const recent = useStore(identityStore, (state) => state.recentRooms);

  useEffect(() => {
    const request = new AbortController();
    void (async () => {
      try {
        const response = await fetch("/api/config", { signal: request.signal });
        if (!response.ok) return;
        const config: unknown = await response.json();
        if (!request.signal.aborted)
          setStorageNotice(roomStorageNotice(config)?.text);
      } catch {
        // Joining and creating remain available when configuration is unavailable.
      }
    })();
    return () => request.abort();
  }, []);

  return (
    <div className="landing">
      <header className="landing-header">
        <Brand />
      </header>
      <main className="landing-card home-card">
        <span className="landing-mark brand-mark" aria-hidden="true" />
        <h1>贴贴板</h1>
        <p>一块随时可分享的协作白板。</p>
        <CreateRoomButton navigate={navigate} />
        <form
          className="join-room"
          onSubmit={(event) => {
            event.preventDefault();
            const id = roomIdFromInput(input, window.location.origin);
            if (id) navigate(`/r/${id}`);
            else setError("请输入当前实例的白板链接或房间 ID。");
          }}
        >
          <label htmlFor="join-room">白板链接或房间 ID</label>
          <div className="join-room-fields">
            <input
              id="join-room"
              autoComplete="off"
              spellCheck={false}
              value={input}
              onChange={(event) => {
                setInput(event.currentTarget.value);
                setError("");
              }}
            />
            <button className="quiet-button" type="submit">
              加入房间
            </button>
          </div>
          {error && (
            <p role="alert" className="landing-error">
              {error}
            </p>
          )}
        </form>
        <section className="recent-rooms" aria-labelledby="recent-heading">
          <h2 id="recent-heading">最近访问白板</h2>
          {recent.length ? (
            <ul>
              {recent.map(({ roomId, title, visitedAt }) => (
                <li key={roomId}>
                  <a href={`/r/${roomId}`}>
                    <strong>{title}</strong>
                    <span className="recent-room-id">{roomId}</span>
                    <time dateTime={new Date(visitedAt).toISOString()}>
                      {dateFormat.format(visitedAt)}
                    </time>
                  </a>
                  <button
                    className="quiet-button"
                    type="button"
                    aria-label="从最近访问列表移除"
                    onClick={() => forgetRoom(roomId)}
                  >
                    移除
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p>暂无访问记录</p>
          )}
        </section>
        {storageNotice && <p className="landing-expiry">{storageNotice}</p>}
      </main>
    </div>
  );
}
