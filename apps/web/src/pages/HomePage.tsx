import { useState } from "react";
import { isRoomId } from "@tietie/shared";
import { Brand } from "../components/Brand";

export function HomePage() {
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");
  async function createRoom(): Promise<void> {
    if (creating) return;
    setCreating(true);
    setError("");
    try {
      const response = await fetch("/api/rooms", { method: "POST" });
      if (!response.ok) throw new Error("Room creation failed");
      const room: unknown = await response.json();
      if (
        !room ||
        typeof room !== "object" ||
        !("roomId" in room) ||
        !isRoomId(room.roomId)
      ) {
        throw new Error("Invalid room response");
      }
      window.location.assign(`/r/${room.roomId}`);
    } catch {
      setError("暂时无法创建白板，请重试。");
      setCreating(false);
    }
  }
  return (
    <div className="landing">
      <header className="landing-header">
        <Brand />
      </header>
      <main className="landing-card">
        <span className="landing-mark brand-mark" aria-hidden="true" />
        <h1>贴贴板</h1>
        <p>一块随时可分享的协作白板。</p>
        <button
          className="primary-button create-button"
          type="button"
          disabled={creating}
          onClick={createRoom}
        >
          {creating ? "正在建房…" : "新建白板"}
        </button>
        {error && (
          <p role="alert" className="landing-error">
            {error}
          </p>
        )}
      </main>
    </div>
  );
}
