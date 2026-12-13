import * as encoding from "lib0/encoding";
import { afterEach, expect, it, vi } from "vitest";
import * as sync from "y-protocols/sync";
import * as Y from "yjs";
import { systemClock } from "../clock.js";
import { SnapshotReplies } from "./snapshot-replies.js";

function step2(doc: Y.Doc, vector: Uint8Array) {
  return encoding.encode((encoder) =>
    sync.writeSyncStep2(encoder, doc, vector),
  );
}

afterEach(() => {
  vi.useRealTimers();
});

it("shares only full replies for the current document version", () => {
  const replies = new SnapshotReplies(systemClock);
  const a = new Y.Doc();
  const b = new Y.Doc();
  const empty = Y.encodeStateVector(a);
  try {
    a.getText("body").insert(0, "old");
    b.getText("body").insert(0, "other");
    const first = replies.encode(a, empty);
    expect(first).toEqual(step2(a, empty));
    expect(replies.encode(a, empty)).toBe(first);
    const seen = Y.encodeStateVector(a);
    expect(replies.encode(a, seen)).toEqual(step2(a, seen));
    expect(() => replies.encode(a, Uint8Array.of(1))).toThrow();
    a.getText("body").insert(3, " new");
    expect(replies.encode(a, empty)).toEqual(step2(a, empty));
    expect(replies.encode(a, seen)).toEqual(step2(a, seen));
    // A deletion leaves the state vector unchanged.
    const previous = Y.encodeStateVector(a);
    a.getText("body").delete(0, 4);
    expect(Y.encodeStateVector(a)).toEqual(previous);
    const edited = replies.encode(a, empty);
    expect(edited).toEqual(step2(a, empty));
    expect(replies.encode(b, empty)).toEqual(step2(b, empty));
    expect(replies.encode(a, empty)).not.toBe(edited);
  } finally {
    a.destroy();
    b.destroy();
  }
});

it("bounds the lifetime and size of shared replies and clears on destroy", () => {
  vi.useFakeTimers();
  const replies = new SnapshotReplies(systemClock);
  const doc = new Y.Doc();
  const empty = Y.encodeStateVector(doc);
  try {
    const first = replies.encode(doc, empty);
    vi.advanceTimersByTime(499);
    expect(replies.encode(doc, empty)).toBe(first);
    vi.advanceTimersByTime(1);
    expect(replies.encode(doc, empty)).not.toBe(first);
    doc.getText("body").insert(0, "a".repeat(1024 * 1024));
    expect(replies.encode(doc, empty)).not.toBe(replies.encode(doc, empty));
    expect(vi.getTimerCount()).toBe(0);
    doc.getText("body").delete(0, 1024 * 1024);
    replies.encode(doc, empty);
    expect(vi.getTimerCount()).toBe(1);
  } finally {
    doc.destroy();
  }
  expect(vi.getTimerCount()).toBe(0);
});
