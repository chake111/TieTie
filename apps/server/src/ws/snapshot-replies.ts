import * as encoding from "lib0/encoding";
import * as sync from "y-protocols/sync";
import type * as Y from "yjs";
import type { Clock } from "../clock.js";

const MAX_REPLY_BYTES = 1024 * 1024;
const REPLY_LIFETIME_MS = 500;

export class SnapshotReplies {
  #entry: { doc: Y.Doc; payload: Uint8Array; cancel(): void } | undefined;

  constructor(private readonly clock: Clock) {}

  encode(doc: Y.Doc, vector: Uint8Array): Uint8Array {
    const fresh = vector.length === 1 && vector[0] === 0;
    if (fresh && this.#entry?.doc === doc) return this.#entry.payload;

    const payload = encoding.encode((encoder) =>
      sync.writeSyncStep2(encoder, doc, vector),
    );
    if (fresh && payload.length <= MAX_REPLY_BYTES) {
      this.clear();
      doc.on("beforeAllTransactions", this.clear);
      doc.on("destroy", this.clear);
      this.#entry = {
        doc,
        payload,
        cancel: this.clock.setTimeout(this.clear, REPLY_LIFETIME_MS),
      };
    }
    return payload;
  }

  clear = (): void => {
    if (!this.#entry) return;
    const { doc, cancel } = this.#entry;
    this.#entry = undefined;
    cancel();
    doc.off("beforeAllTransactions", this.clear);
    doc.off("destroy", this.clear);
  };
}
