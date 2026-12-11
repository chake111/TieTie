import { afterEach, expect, it, vi } from "vitest";

async function openTab() {
  vi.resetModules();
  return import("./identity-store");
}

const firstId = "aaaaaaaaaaaaaaaa";
const secondId = "bbbbbbbbbbbbbbbb";

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

it("preserves interleaved visits and keeps a forgotten legacy room removed on a stale rename", async () => {
  localStorage.setItem(
    "tietie.recent-rooms",
    JSON.stringify([{ roomId: firstId, visitedAt: 1, title: "First" }]),
  );
  const a = await openTab();
  const b = await openTab();
  b.rememberRoom(secondId, "Second");
  a.updateRecentTitle(firstId, "First updated");
  expect(
    a.identityStore.getState().recentRooms.map((room) => room.title),
  ).toEqual(["Second", "First updated"]);
  b.updateRecentTitle(firstId, "First");
  expect(
    b.identityStore.getState().recentRooms.map((room) => room.title),
  ).toEqual(["Second", "First"]);

  a.forgetRoom(firstId);
  b.updateRecentTitle(firstId, "Stale edit");
  expect(
    (await openTab()).identityStore
      .getState()
      .recentRooms.map((room) => room.roomId),
  ).toEqual([secondId]);

  b.rememberRoom(firstId, "Revisited");
  window.dispatchEvent(
    new StorageEvent("storage", {
      key: "tietie.recent-rooms.visit." + firstId,
    }),
  );
  expect(
    a.identityStore
      .getState()
      .recentRooms.find((room) => room.roomId === firstId)?.title,
  ).toBe("Revisited");
});

it("keeps all session visits after a quota error", async () => {
  const tab = await openTab();
  tab.rememberRoom(firstId, "First");
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new DOMException("Full", "QuotaExceededError");
  });
  tab.rememberRoom(secondId, "Second");
  tab.updateRecentTitle(firstId, "Renamed");
  expect(
    tab.identityStore.getState().recentRooms.map((room) => room.title),
  ).toEqual(["Second", "Renamed"]);
  tab.forgetRoom(firstId);
  expect(
    tab.identityStore.getState().recentRooms.map((room) => room.roomId),
  ).toEqual([secondId]);
});
