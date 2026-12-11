import { isRoomId } from "@tietie/shared";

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

export function roomExpiryText(config: unknown): string | undefined {
  if (!config || typeof config !== "object" || !("roomIdleTtlDays" in config))
    return;
  const days = config.roomIdleTtlDays;
  if (typeof days !== "number" || !Number.isSafeInteger(days) || days < 0)
    return;
  if (days === 0) return "当前实例已关闭自动过期清理";
  return `闲置 ${days} 天后将自动清理白板`;
}
