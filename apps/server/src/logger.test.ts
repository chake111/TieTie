import { expect, it, vi } from "vitest";
import { hashRoomFromRequestPath, hashRoomIdForLog } from "./logger.js";

it("correlates room routes only within the same module lifetime", async () => {
  const id = "SyntheticRoomKey0001";
  const hash = hashRoomIdForLog(id);
  expect(hash).toMatch(/^[a-f0-9]{10}$/);
  for (const prefix of ["/r/", "/ws/", "/api/rooms/"]) {
    expect(hashRoomFromRequestPath(prefix + id + "?query=marker")).toBe(hash);
  }
  expect(hashRoomFromRequestPath("/unknown/" + id)).toBeNull();
  vi.resetModules();
  const fresh = await import("./logger.js");
  expect(fresh.hashRoomIdForLog(id)).not.toBe(hash);
});
