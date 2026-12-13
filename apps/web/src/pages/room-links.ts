import { CURSOR_QUERY, isRoomId } from "@tietie/shared";

export function roomIdFromPath(path: string): string | undefined {
  const id = /^\/r\/([^/]+)\/?$/.exec(path)?.[1];
  return isRoomId(id) ? id : undefined;
}

export function roomIdFromInput(
  value: string,
  origin: string,
): string | undefined {
  const input = value.trim();
  if (isRoomId(input)) return input;
  try {
    const link = new URL(input);
    if (link.origin === origin && !link.username && !link.password) {
      return roomIdFromPath(link.pathname);
    }
  } catch {
    return undefined;
  }
  return undefined;
}

export function roomStorageNotice(config: unknown): string | undefined {
  if (
    config &&
    typeof config === "object" &&
    "ephemeralStorage" in config &&
    config.ephemeralStorage === true
  )
    return "演示白板仅临时保存，请另存重要内容";
}

export function roomSocketUrl(id: string): string {
  const url = new URL(`/ws/${id}`, window.location.href);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.search = CURSOR_QUERY;
  return url.toString();
}

export function retentionNotice(config: unknown) {
  if (!config || typeof config !== "object" || !("roomIdleTtlDays" in config))
    return;
  const days = config.roomIdleTtlDays;
  if (typeof days !== "number" || !Number.isSafeInteger(days) || days < 0)
    return;
  if (days === 0)
    return { label: "保存期限", text: "此站点已关闭闲置白板自动清理。" };
  const hours =
    "emptyRoomTtlHours" in config ? config.emptyRoomTtlHours : undefined;
  const empty =
    typeof hours === "number" && Number.isSafeInteger(hours) && hours > 0
      ? "空白板闲置 " + Math.min(hours, days * 24) + " 小时后自动删除。"
      : "";
  return {
    label: "闲置 " + days + " 天后清理",
    text:
      "有内容的白板闲置 " +
      days +
      " 天后自动删除。" +
      empty +
      "有人在线的白板会保留。",
  };
}
