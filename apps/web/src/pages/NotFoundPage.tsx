import { useStore } from "zustand";
import { Brand } from "../components/Brand";
import { CreateRoomButton } from "../components/CreateRoomButton";
import { forgetRoom, identityStore } from "../store/identity-store";

export function NotFoundPage({
  roomId,
  unavailable = false,
  navigate,
}: {
  roomId?: string;
  unavailable?: boolean;
  navigate(path: string): void;
}) {
  const recent = useStore(identityStore, (state) => state.recentRooms);
  return (
    <div className="landing">
      <header className="landing-header">
        <Brand />
      </header>
      <main className="landing-card">
        <h1>{unavailable ? "暂时无法打开白板" : "白板不存在或已过期"}</h1>
        <div className="landing-actions">
          <a href="/" className="quiet-button create-button">
            返回入口页
          </a>
          <CreateRoomButton navigate={navigate} />
        </div>
        {!unavailable &&
          roomId &&
          recent.some((room) => room.roomId === roomId) && (
            <button
              className="quiet-button"
              type="button"
              onClick={() => forgetRoom(roomId)}
            >
              从最近访问列表移除
            </button>
          )}
      </main>
    </div>
  );
}
