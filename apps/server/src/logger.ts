import { createHash, randomBytes } from "node:crypto";

const roomLogSalt = randomBytes(32);
const roomPath = /^\/(?:r|ws|api\/rooms)\/([A-Za-z0-9_-]{16,64})(?:[/?]|$)/;

export function hashRoomIdForLog(roomId: string): string {
  return createHash("sha256")
    .update(roomId)
    .update(roomLogSalt)
    .digest("hex")
    .slice(0, 10);
}

export function hashRoomFromRequestPath(url: string): string | null {
  const roomId = roomPath.exec(url)?.[1];
  return roomId ? hashRoomIdForLog(roomId) : null;
}
