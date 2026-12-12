// @vitest-environment jsdom

import { expect, it, vi } from "vitest";
import * as Y from "yjs";
import {
  Awareness,
  applyAwarenessUpdate,
  encodeAwarenessUpdate,
} from "y-protocols/awareness";
import {
  decodeUuidSelection,
  encodeFrame,
  FrameType,
  type CursorFrame,
} from "@tietie/shared";
import { RoomAwareness } from "./awareness";

const identity = {
  clientId: "visitor",
  nickname: "山雀",
  color: "violet",
} as const;

it("coalesces pointer and selection writes and encodes up to 500 IDs in one frame", () => {
  vi.useFakeTimers();
  const receiverDoc = new Y.Doc();
  const receiver = new Awareness(receiverDoc);
  const sent = vi.fn((payload: Uint8Array) => {
    applyAwarenessUpdate(receiver, payload, "remote");
  });
  const presence = new RoomAwareness(identity, sent, vi.fn());
  try {
    const ids = Array.from(
      { length: 510 },
      (_, index) =>
        `4a90f6d9-75b7-4bd5-beaa-${index.toString(16).padStart(12, "0")}`,
    );
    presence.setConnected(true);
    expect(sent).toHaveBeenCalledTimes(1);
    presence.setSelection(["invalid", ...ids]);
    presence.setCursor({ x: 30, y: 40 });
    presence.setCursor({ x: 31, y: 42 });
    vi.advanceTimersByTime(82);
    expect(sent).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    expect(sent).toHaveBeenCalledTimes(2);
    const state = [...receiver.getStates()].find(
      ([id]) => id !== receiverDoc.clientID,
    )?.[1];
    expect(state?.cursor).toEqual({ x: 31, y: 42 });
    expect(decodeUuidSelection(state?.selection)).toEqual(ids.slice(0, 500));
    const payload = sent.mock.lastCall![0];
    expect(
      encodeFrame({ type: FrameType.AWARENESS, payload }).byteLength,
    ).toBeLessThanOrEqual(16_384);
  } finally {
    presence.destroy();
    receiver.destroy();
    receiverDoc.destroy();
    vi.useRealTimers();
  }
});

it("keeps large selections through cursor motion and refreshes on changes and reconnect", () => {
  vi.useFakeTimers();
  const members = vi.fn();
  const cursor = vi.fn();
  const receiver = new RoomAwareness(identity, vi.fn(), members);
  receiver.observeCursors(cursor);
  const full = vi.fn((payload: Uint8Array) => receiver.receive(payload));
  const move = vi.fn((frame: CursorFrame) => {
    receiver.receiveCursor(frame);
    return true;
  });
  const sender = new RoomAwareness(identity, full, vi.fn(), move);
  const step = () => vi.advanceTimersByTime(83);
  const ids = Array.from(
    { length: 500 },
    (_, i) => "00000000-0000-4000-8000-" + String(i).padStart(12, "0"),
  );
  try {
    receiver.setConnected(true);
    sender.setSelection(ids);
    sender.setConnected(true);
    for (let i = 1; i <= 20; i++) {
      sender.setCursor({ x: i, y: -0.5 });
      step();
    }
    expect(full).toHaveBeenCalledTimes(1);
    expect(move).toHaveBeenCalledTimes(20);
    expect(members).toHaveBeenCalledTimes(1);
    expect(cursor).toHaveBeenLastCalledWith(
      expect.objectContaining({ selectedIds: ids }),
      { x: 20, y: -0.5 },
    );
    receiver.receiveCursor(move.mock.calls[0]![0]);
    sender.setCursor({ x: 9, y: 0 });
    sender.setCursor({ x: 20, y: -0.5 });
    step();
    expect(move).toHaveBeenCalledTimes(20);
    expect(cursor.mock.lastCall![1]).toEqual({ x: 20, y: -0.5 });
    sender.setSelection([]);
    sender.setIdentity({ ...identity, nickname: "新昵称" });
    sender.setCursor({ x: 10, y: 20 });
    step();
    expect(full).toHaveBeenCalledTimes(2);
    expect(members.mock.lastCall![0][0]).toMatchObject({
      nickname: "新昵称",
      selectedIds: [],
    });
    sender.setCursor(undefined);
    step();
    expect(cursor.mock.lastCall![1]).toBeUndefined();
    expect(full).toHaveBeenCalledTimes(3);
    sender.setConnected(false);
    receiver.setConnected(false);
    receiver.setConnected(true);
    receiver.receiveCursor(move.mock.lastCall![0]);
    expect(members.mock.lastCall![0]).toEqual([]);
    sender.setConnected(true);
    expect(full).toHaveBeenCalledTimes(4);
    for (let i = 1; i <= 185; i++) {
      sender.setCursor({ x: i, y: 2 });
      step();
    }
    expect(full).toHaveBeenCalledTimes(5);
    expect(cursor.mock.lastCall![1]).toEqual({ x: 185, y: 2 });
    expect(move.mock.lastCall![0].baseClock).toBeGreaterThan(
      move.mock.calls[0]![0].baseClock,
    );
  } finally {
    sender.destroy();
    receiver.destroy();
    vi.useRealTimers();
  }
});

it("keeps a moving peer live and compares subsequent full snapshots with its latest cursor", () => {
  vi.useFakeTimers();
  const remote = new Y.Doc();
  const source = new Awareness(remote);
  const members = vi.fn();
  const cursor = vi.fn();
  const receiver = new RoomAwareness(identity, vi.fn(), members);
  receiver.observeCursors(cursor);
  try {
    receiver.setConnected(true);
    const state = {
      nickname: "山雀",
      color: "violet",
      selection: "",
      cursor: { x: 1, y: 2 },
    };
    source.setLocalState(state);
    receiver.receive(encodeAwarenessUpdate(source, [remote.clientID]));
    const baseClock = source.meta.get(remote.clientID)!.clock;
    for (let i = 1; i <= 3; i++) {
      vi.advanceTimersByTime(11_000);
      receiver.receiveCursor({
        type: FrameType.CURSOR,
        clientId: remote.clientID,
        baseClock,
        clock: baseClock + i,
        cursor: { x: i + 1, y: 2 },
      });
    }
    expect(cursor.mock.lastCall![1]).toEqual({ x: 4, y: 2 });
    expect(members).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 4; i++) source.setLocalState(state);
    receiver.receive(encodeAwarenessUpdate(source, [remote.clientID]));
    expect(cursor.mock.lastCall![1]).toEqual(state.cursor);
    source.setLocalState(null);
    receiver.receive(encodeAwarenessUpdate(source, [remote.clientID]));
    expect(cursor.mock.lastCall![1]).toBeUndefined();
    expect(members.mock.lastCall![0]).toEqual([]);
  } finally {
    receiver.destroy();
    source.destroy();
    remote.destroy();
    vi.useRealTimers();
  }
});

it("republishes the same position in full after a synchronous cursor write failure", () => {
  vi.useFakeTimers();
  const full = vi.fn();
  const presence = new RoomAwareness(identity, full, vi.fn(), () => {
    presence.setConnected(false);
    return false;
  });
  try {
    presence.setConnected(true);
    presence.setCursor({ x: 10, y: 20 });
    vi.advanceTimersByTime(83);
    expect(full).toHaveBeenCalledTimes(1);
    presence.setConnected(true);
    expect(full).toHaveBeenCalledTimes(2);
  } finally {
    presence.destroy();
    vi.useRealTimers();
  }
});

it("clears offline peers and accepts replay of their unchanged clocks on reconnect", () => {
  const peerDoc = new Y.Doc();
  const peer = new Awareness(peerDoc);
  const members = vi.fn();
  const cursors = vi.fn();
  const presence = new RoomAwareness(identity, vi.fn(), members);
  const unobserve = presence.observeCursors(cursors);
  try {
    peer.setLocalState({
      nickname: "江\u202E风",
      color: "not-a-token",
      cursor: { x: 9, y: -90_000 },
      selection: "not+base64",
    });
    const frame = encodeAwarenessUpdate(peer, [peerDoc.clientID]);
    presence.setConnected(true);
    presence.receive(frame);
    const last = members.mock.lastCall![0][0];
    expect(last).toMatchObject({
      nickname: "江风",
      color: "indigo",
      selectedIds: [],
    });
    expect(cursors).toHaveBeenLastCalledWith(last, { x: 9, y: -50_000 });
    presence.setConnected(false);
    expect(members).toHaveBeenLastCalledWith([]);
    expect(cursors).toHaveBeenLastCalledWith(last, undefined);
    presence.setConnected(true);
    presence.receive(frame);
    expect(members).toHaveBeenLastCalledWith([last]);
  } finally {
    unobserve();
    presence.destroy();
    peer.destroy();
    peerDoc.destroy();
  }
});
