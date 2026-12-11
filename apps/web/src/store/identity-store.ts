import { createStore } from "zustand/vanilla";
import {
  AVATAR_TONES,
  DEFAULT_TOKENS,
  isRoomId,
  normalizeTitle,
  sanitizeNickname,
  type AvatarColor,
} from "@tietie/shared";

export interface Identity {
  clientId: string;
  nickname: string;
  color: AvatarColor;
}

export interface RecentRoom {
  roomId: string;
  title: string;
  visitedAt: number;
}

const IDENTITY_KEY = "tietie.identity";
const RECENTS_KEY = "tietie.recent-rooms";
const VISIT_PREFIX = RECENTS_KEY + ".visit.";
const TITLE_PREFIX = RECENTS_KEY + ".title.";
const names = ["松鼠", "雨燕", "海獭", "山雀", "小鹿", "云雀"] as const;
const colors = Object.keys(AVATAR_TONES) as AvatarColor[];

export function newEntityId(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function parseStored(value: string | null): unknown {
  try {
    return value === null ? undefined : JSON.parse(value);
  } catch {
    return undefined;
  }
}

function write(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // The current tab retains its state when storage is unavailable.
  }
}

function readIdentity(): Identity {
  let saved: unknown;
  try {
    saved = parseStored(localStorage.getItem(IDENTITY_KEY));
  } catch {
    // A browser with storage disabled still gets a tab-local identity.
  }
  if (
    saved &&
    typeof saved === "object" &&
    "clientId" in saved &&
    isRoomId(saved.clientId) &&
    "nickname" in saved &&
    "color" in saved &&
    typeof saved.color === "string"
  ) {
    const nickname = sanitizeNickname(saved.nickname);
    if (nickname && Object.hasOwn(AVATAR_TONES, saved.color)) {
      return {
        clientId: saved.clientId,
        nickname,
        color: saved.color as AvatarColor,
      };
    }
  }
  const next: Identity = {
    clientId: newEntityId(),
    nickname: names.at(Math.floor(Math.random() * names.length)) ?? "访客",
    color:
      colors.at(Math.floor(Math.random() * colors.length)) ??
      DEFAULT_TOKENS.avatarColor,
  };
  write(IDENTITY_KEY, next);
  return next;
}

function recentRoom(value: unknown): RecentRoom | undefined {
  if (
    !value ||
    typeof value !== "object" ||
    !("roomId" in value) ||
    !isRoomId(value.roomId) ||
    !("title" in value) ||
    !("visitedAt" in value) ||
    typeof value.visitedAt !== "number" ||
    !Number.isFinite(value.visitedAt) ||
    Math.abs(value.visitedAt) > 8.64e15
  )
    return;
  return {
    roomId: value.roomId,
    title: normalizeTitle(value.title),
    visitedAt: value.visitedAt,
  };
}

function legacyVisits(storage: Storage): Map<string, RecentRoom> {
  const rooms = new Map<string, RecentRoom>();
  const stored = parseStored(storage.getItem(RECENTS_KEY));
  if (Array.isArray(stored)) {
    for (const value of stored) {
      const room = recentRoom(value);
      if (room) rooms.set(room.roomId, room);
    }
  }
  return rooms;
}

let memoryOnly = false;

function syncRecents(
  fallback: RecentRoom[],
  change?: (storage: Storage) => void,
): RecentRoom[] {
  if (memoryOnly) return fallback;
  try {
    const storage = window.localStorage;
    change?.(storage);
    const rooms = legacyVisits(storage);
    for (const key of Object.keys(storage)) {
      if (!key.startsWith(VISIT_PREFIX)) continue;
      const id = key.slice(VISIT_PREFIX.length);
      const value = parseStored(storage.getItem(key));
      const room = recentRoom(value);
      if (room?.roomId === id) rooms.set(id, room);
      else if (value === null) rooms.delete(id);
    }
    for (const room of rooms.values()) {
      const title = storage.getItem(TITLE_PREFIX + room.roomId);
      if (title !== null) room.title = normalizeTitle(title);
    }
    return [...rooms.values()].sort((a, b) => b.visitedAt - a.visitedAt);
  } catch {
    memoryOnly = true;
    return fallback;
  }
}

export const identityStore = createStore(() => ({
  identity: readIdentity(),
  recentRooms: syncRecents([]),
}));

if (typeof window !== "undefined")
  window.addEventListener("storage", ({ key }) => {
    if (
      key === null ||
      key === RECENTS_KEY ||
      key.startsWith(VISIT_PREFIX) ||
      key.startsWith(TITLE_PREFIX)
    ) {
      identityStore.setState(({ recentRooms }) => ({
        recentRooms: syncRecents(recentRooms),
      }));
    }
  });

export function renameIdentity(value: string): void {
  const nickname = sanitizeNickname(value);
  if (!nickname) return;
  const identity = { ...identityStore.getState().identity, nickname };
  identityStore.setState({ identity });
  write(IDENTITY_KEY, identity);
}

export function rememberRoom(roomId: string, title: string): void {
  const entry = { roomId, title: normalizeTitle(title), visitedAt: Date.now() };
  const recentRooms = [
    entry,
    ...identityStore
      .getState()
      .recentRooms.filter((room) => room.roomId !== roomId),
  ];
  identityStore.setState({
    recentRooms: syncRecents(recentRooms, (storage) => {
      storage.setItem(VISIT_PREFIX + roomId, JSON.stringify(entry));
      storage.removeItem(TITLE_PREFIX + roomId);
    }),
  });
}

export function forgetRoom(roomId: string): void {
  const recentRooms = identityStore
    .getState()
    .recentRooms.filter((room) => room.roomId !== roomId);
  identityStore.setState({
    recentRooms: syncRecents(recentRooms, (storage) => {
      // Older clients stored every visit under one key. Only mask this entry.
      if (legacyVisits(storage).has(roomId))
        storage.setItem(VISIT_PREFIX + roomId, "null");
      else storage.removeItem(VISIT_PREFIX + roomId);
      storage.removeItem(TITLE_PREFIX + roomId);
    }),
  });
}

export function updateRecentTitle(roomId: string, title: string): void {
  const { recentRooms } = identityStore.getState();
  const normalized = normalizeTitle(title);
  const next = recentRooms.map((room) =>
    room.roomId === roomId ? { ...room, title: normalized } : room,
  );
  identityStore.setState({
    recentRooms: syncRecents(next, (storage) => {
      // A remote title update cannot re-create a visit removed in another tab.
      const visit = storage.getItem(VISIT_PREFIX + roomId);
      if (visit === null ? legacyVisits(storage).has(roomId) : visit !== "null")
        storage.setItem(TITLE_PREFIX + roomId, normalized);
    }),
  });
}
