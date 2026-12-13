import { getRoomRoots, normalizeTitle } from "@tietie/shared";
import * as Y from "yjs";
import { roomSocketUrl } from "../pages/room-links";
import { SyncClient } from "./sync-client";

// Use the same shared text and write acknowledgement as the editor. Never
// publish presence or mark a visit just because the user renamed a board.
export function renameBoard(
  id: string,
  expected: string,
  next: string,
  signal: AbortSignal,
): Promise<string> {
  return new Promise((resolve, reject) => {
    let sent = false;
    let closed = false;
    const client = new SyncClient({
      url: roomSocketUrl(id),
      onStatus: () => queueMicrotask(check),
      onRecovery: () => queueMicrotask(fail),
    });
    const timeout = window.setTimeout(fail, 10000);
    function finish(title?: string) {
      if (closed) return;
      closed = true;
      window.clearTimeout(timeout);
      signal.removeEventListener("abort", fail);
      client.destroy();
      if (title === undefined) reject(new Error("Rename unavailable"));
      else resolve(title);
    }
    function fail() {
      finish();
    }
    function check() {
      if (closed) return;
      const status = client.status;
      if (status.state === "REJECTED" || status.isStorageFull) return fail();
      if (status.state !== "CONNECTED" || !status.hasLoadedSnapshot) return;
      const text = getRoomRoots(client.doc).meta.get("title");
      if (!(text instanceof Y.Text)) return fail();
      const current = normalizeTitle(text.toString());
      if (sent) {
        if (!status.hasUnsyncedChanges) finish(current);
        return;
      }
      if (current !== expected || current === next) return finish(current);
      sent = true;
      client.doc.transact(() => {
        text.delete(0, text.length);
        text.insert(0, next);
      });
    }
    if (signal.aborted) return fail();
    signal.addEventListener("abort", fail);
    client.start();
  });
}
