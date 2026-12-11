import type { SyncStatus } from "../sync/sync-client";
import { CreateRoomButton } from "./CreateRoomButton";

function statusNotice(status: SyncStatus): string | undefined {
  switch (status.issue) {
    case "SCHEMA_UNSUPPORTED":
      return "应用已更新，请刷新页面。";
    case "ROOM_NOT_FOUND":
      return "白板已过期。当前画布可查看和复制，刷新或关闭页面后将清空。";
    case "ROOM_FULL":
      return "房间人数已满，请稍后重试。";
    case "IP_ROOM_CONN_LIMIT":
    case "IP_GLOBAL_CONN_LIMIT":
      return "当前设备连接数过多，请关闭多余标签页。";
    case "PROTOCOL_ERROR":
    case "RATE_LIMITED":
      return "同步遇到问题，请刷新页面后重试。";
    case "PAYLOAD_TOO_LARGE":
      return "同步数据包异常超限，请刷新页面后重试。";
    case "SERVER_BUSY":
      return "服务繁忙。未同步的改动仍保存在此页面。";
    case "STORAGE_CAPACITY_EXCEEDED":
      return "服务存储空间已满。可删除部分内容释放空间。";
    case "NETWORK_INTERRUPTED":
    case "SERVER_SHUTDOWN":
      return status.hasUnsyncedChanges
        ? "当前离线，刷新或关闭页面将丢失未同步内容。"
        : "连接已中断，正在重新连接。";
  }
  if (status.isStorageFull) return "白板存储已满。删除部分内容后可继续编辑。";
  if (status.state === "REJECTED") return "连接已中断，请刷新页面后重试。";
  return undefined;
}

export function StatusBanner({
  status,
  onRetry,
  onRecheckStorage,
  navigate,
}: {
  status?: SyncStatus;
  onRetry(): void;
  onRecheckStorage(): void;
  navigate(path: string): void;
}) {
  const notice = status && statusNotice(status);
  if (!notice) return null;
  return (
    <aside className="status-banner" role="alert">
      <span>{notice}</span>
      {status?.issue === "ROOM_NOT_FOUND" && status.hasLoadedSnapshot && (
        <div className="expired-room-actions">
          <a href="/" className="quiet-button create-button">
            返回入口页
          </a>
          <CreateRoomButton navigate={navigate} />
        </div>
      )}
      {status?.isStorageFull && (
        <button
          type="button"
          className="quiet-button"
          disabled={status.state !== "CONNECTED"}
          onClick={onRecheckStorage}
        >
          重新检查
        </button>
      )}
      {status?.issue === "SERVER_BUSY" && status.state === "REJECTED" && (
        <button type="button" className="quiet-button" onClick={onRetry}>
          重试
        </button>
      )}
    </aside>
  );
}
