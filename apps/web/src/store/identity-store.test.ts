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

it.each([false, true])(
  "clears a forgotten board and its details after reload (quota exceeded %s)",
  async (full) => {
    const tab = await openTab();
    tab.rememberRoom(firstId, "First");
    tab.updateRecentTitle(firstId, "Renamed");
    tab.organizeRoom(firstId, { group: "Work", progress: "待开始" });
    tab.updateCover(firstId, [{ x: 5, y: 4, w: 6, h: 7, color: "yellow" }]);
    const stale = await openTab();
    expect(stale.identityStore.getState().recentRooms[0]).toMatchObject({
      group: "Work",
      progress: "待开始",
      cover: [{ color: "yellow" }],
    });
    if (full) {
      vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
        throw new DOMException("Full", "QuotaExceededError");
      });
      tab.organizeRoom(firstId, { progress: "进行中" });
    }
    tab.forgetRoom(firstId);
    vi.restoreAllMocks();
    stale.updateCover(firstId, [{ x: 20, y: 10, w: 4, h: 6, color: "blue" }]);
    stale.organizeRoom(firstId, { group: "Later" });
    expect(
      Object.keys(localStorage).some((key) => key.endsWith("." + firstId)),
    ).toBe(false);
    expect((await openTab()).identityStore.getState().recentRooms).toHaveLength(
      0,
    );
  },
);
