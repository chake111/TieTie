// @vitest-environment jsdom

import { expect, it, vi } from "vitest";
import * as Y from "yjs";
import {
  Awareness,
  applyAwarenessUpdate,
  encodeAwarenessUpdate,
} from "y-protocols/awareness";
import { decodeUuidSelection, encodeFrame, FrameType } from "@tietie/shared";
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
