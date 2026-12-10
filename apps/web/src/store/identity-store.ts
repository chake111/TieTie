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

function read(key: string): unknown {
  try {
    const value = localStorage.getItem(key);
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
  const saved = read(IDENTITY_KEY);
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

function readRecents(): RecentRoom[] {
  const stored = read(RECENTS_KEY);
  if (!Array.isArray(stored)) return [];
  return stored
    .flatMap((value: unknown) => {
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
        return [];
      return [
        {
          roomId: value.roomId,
          title: normalizeTitle(value.title),
          visitedAt: value.visitedAt,
        },
      ];
    })
    .sort((a, b) => b.visitedAt - a.visitedAt);
}

export const identityStore = createStore(() => ({
  identity: readIdentity(),
  recentRooms: readRecents(),
}));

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
  identityStore.setState({ recentRooms });
  write(RECENTS_KEY, recentRooms);
}

export function forgetRoom(roomId: string): void {
  const recentRooms = identityStore
    .getState()
    .recentRooms.filter((room) => room.roomId !== roomId);
  identityStore.setState({ recentRooms });
  write(RECENTS_KEY, recentRooms);
}

export function updateRecentTitle(roomId: string, title: string): void {
  const { recentRooms } = identityStore.getState();
  const normalized = normalizeTitle(title);
  if (
    !recentRooms.some(
      (room) => room.roomId === roomId && room.title !== normalized,
    )
  )
    return;
  const next = recentRooms.map((room) =>
    room.roomId === roomId ? { ...room, title: normalized } : room,
  );
  identityStore.setState({ recentRooms: next });
  write(RECENTS_KEY, next);
}
