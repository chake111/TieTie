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

type StorageNotice = { kind: "temporary" | "expiry"; text: string };

export function roomStorageNotice(config: unknown): StorageNotice | undefined {
  if (!config || typeof config !== "object") return;
  if ("ephemeralStorage" in config && config.ephemeralStorage === true) {
    return {
      kind: "temporary",
      text: "演示白板使用临时存储，空间重建后可能清空，请另存重要内容",
    };
  }
  if (!("roomIdleTtlDays" in config)) return;
  const days = config.roomIdleTtlDays;
  if (typeof days !== "number" || !Number.isSafeInteger(days) || days < 0)
    return;
  return {
    kind: "expiry",
    text:
      days === 0
        ? "当前实例已关闭自动过期清理"
        : `闲置 ${days} 天后将自动清理白板`,
  };
}
