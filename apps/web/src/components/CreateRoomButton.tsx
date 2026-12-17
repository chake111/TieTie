import { useCallback, useRef, useState } from "react";
import { isRoomId } from "@tietie/shared";
import { BoardIcon } from "./BoardIcon";

export function CreateRoomButton({
  navigate,
}: {
  navigate(path: string): void;
}) {
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef<AbortController | undefined>(undefined);

  const cancelOnDetach = useCallback(() => () => pending.current?.abort(), []);

  async function createRoom(): Promise<void> {
    if (pending.current) return;
    const request = new AbortController();
    pending.current = request;
    setCreating(true);
    setError("");
    try {
      const response = await fetch("/api/rooms", {
        method: "POST",
        signal: request.signal,
      });
      if (response.status === 429) {
        const delay = Number(response.headers.get("Retry-After"));
        const retry =
          delay > 3600
            ? Math.ceil(delay / 3600) + " 小时后"
            : delay > 60
              ? Math.ceil(delay / 60) + " 分钟后"
              : delay > 0
                ? Math.ceil(delay) + " 秒后"
                : "稍后";
        if (!request.signal.aborted)
          setError("新建白板过于频繁，请" + retry + "再试。");
        return;
      }
      if (response.status === 503) {
        const failure: { code?: string } = await response.json();
        if (failure.code === "STORAGE_CAPACITY_EXCEEDED") {
          if (!request.signal.aborted)
            setError("服务存储已满，暂时无法新建白板。");
          return;
        }
      }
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
      if (!request.signal.aborted) navigate(`/r/${room.roomId}`);
    } catch {
      if (!request.signal.aborted) setError("暂时无法创建白板，请重试。");
    } finally {
      pending.current = undefined;
      if (!request.signal.aborted) setCreating(false);
    }
  }

  return (
    <div className="create-room-action">
      <button
        ref={cancelOnDetach}
        className="primary-button create-button"
        type="button"
        disabled={creating}
        onClick={createRoom}
      >
        <BoardIcon name="plus" size={18} />
        {creating ? "正在创建…" : "新建白板"}
      </button>
      {error && (
        <p role="alert" className="landing-error">
          {error}
        </p>
      )}
    </div>
  );
}
