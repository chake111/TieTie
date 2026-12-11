import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import * as sync from "y-protocols/sync";
import * as Y from "yjs";
import {
  ChunkReassembler,
  decodeFrame,
  encodeFrame,
  encodeSyncFrames,
  ErrorCode,
  FrameType,
  MAX_SYNC_PAYLOAD_BYTES,
  schemaVersion,
  type ControlMessage,
  type SyncFrame,
  type TimeoutScheduler,
  WsCloseCode,
} from "@tietie/shared";

export interface SyncSocket {
  binaryType: BinaryType;
  readonly readyState: number;
  onopen: ((event: Event) => void) | null;
  onmessage: ((event: MessageEvent) => void) | null;
  onclose: ((event: CloseEvent) => void) | null;
  send(data: Uint8Array): void;
  close(): void;
}

export type SyncState =
  "CONNECTING" | "HANDSHAKING" | "CONNECTED" | "OFFLINE" | "REJECTED";
export type RecoveryReason =
  "ROOM_STORAGE_FULL" | "STORAGE_CAPACITY_EXCEEDED" | "LOCAL_PAYLOAD_TOO_LARGE";
type SyncIssue =
  | keyof typeof ErrorCode
  | "SCHEMA_UNSUPPORTED"
  | "NETWORK_INTERRUPTED"
  | "CONNECTION_CLOSED";

export interface SyncStatus {
  readonly state: SyncState;
  readonly issue: SyncIssue | undefined;
  readonly hasUnsyncedChanges: boolean;
  readonly hasLoadedSnapshot: boolean;
  readonly isStorageFull: boolean;
  readonly lastSentSeq: number;
  readonly lastAckedSeq: number;
}

interface SyncClientOptions {
  url: string;
  createSocket?: (url: string) => SyncSocket;
  random?: () => number;
  onStatus?: (status: SyncStatus) => void;
  onRecovery?: (reason: RecoveryReason, doc: Y.Doc) => void;
  onAwareness?: (payload: Uint8Array) => void;
}

interface OutboundSync {
  readonly payload: Uint8Array;
  readonly isWrite: boolean;
  readonly update?: Uint8Array;
}

const REMOTE_SYNC = Symbol("remote-sync");
const browserTimers: TimeoutScheduler = {
  setTimeout(callback, delayMs) {
    const timer = window.setTimeout(callback, delayMs);
    return () => window.clearTimeout(timer);
  },
};

function writeUpdate(update: Uint8Array): OutboundSync {
  return {
    payload: encoding.encode((encoder) => sync.writeUpdate(encoder, update)),
    isWrite: true,
    update,
  };
}

export class SyncClient {
  readonly #options: SyncClientOptions;
  readonly #chunks: ChunkReassembler;
  readonly #outbox: OutboundSync[] = [];
  readonly #unacked = new Map<number, Uint8Array>();
  #offlineUpdates: Uint8Array[] = [];
  #doc = new Y.Doc();
  #socket: SyncSocket | undefined;
  #cancelRetry: (() => void) | undefined;
  #retryAttempt = 0;
  #state: SyncState = "OFFLINE";
  #issue: SyncIssue | undefined;
  #hasUnsyncedChanges = false;
  #hasLoadedSnapshot = false;
  #isStorageFull = false;
  #lastSentSeq = 0;
  #lastAckedSeq = 0;
  #transferId = 0;
  #started = false;
  #destroyed = false;
  #sending = false;

  constructor(options: SyncClientOptions) {
    this.#options = options;
    this.#doc.on("update", this.#onLocalUpdate);
    this.#chunks = new ChunkReassembler(browserTimers, () =>
      this.#reject("PROTOCOL_ERROR"),
    );
  }

  get doc(): Y.Doc {
    return this.#doc;
  }

  get status(): SyncStatus {
    return {
      state: this.#state,
      issue: this.#issue,
      hasUnsyncedChanges: this.#hasUnsyncedChanges,
      hasLoadedSnapshot: this.#hasLoadedSnapshot,
      isStorageFull: this.#isStorageFull,
      lastSentSeq: this.#lastSentSeq,
      lastAckedSeq: this.#lastAckedSeq,
    };
  }

  start(): void {
    if (this.#destroyed || this.#started) return;
    this.#started = true;
    this.#connect();
  }

  retry(): void {
    if (
      !this.#destroyed &&
      this.#state === "REJECTED" &&
      this.#issue === ErrorCode.SERVER_BUSY
    ) {
      this.#retryAttempt = 0;
      this.#connect();
    }
  }

  recheckStorage(): void {
    if (this.#state !== "CONNECTED" || !this.#isStorageFull) return;
    this.#requestSnapshot();
    this.#pump();
  }

  sendAwareness(payload: Uint8Array): boolean {
    const socket = this.#socket;
    if (!socket || this.#state !== "CONNECTED") return false;
    const frame = encodeFrame({ type: FrameType.AWARENESS, payload });
    return this.#sendBytes(socket, frame);
  }

  destroy(): void {
    if (this.#destroyed) return;
    this.#destroyed = true;
    this.#cancelRetry?.();
    this.#cancelRetry = undefined;
    this.#detachSocket();
    this.#clearWrites();
    this.#setUnsynced(false);
    this.#doc.off("update", this.#onLocalUpdate);
    this.#doc.destroy();
  }

  #connect(): void {
    this.#state = "CONNECTING";
    this.#publish();
    if (this.#destroyed) return;

    const createSocket =
      this.#options.createSocket ?? ((url: string) => new WebSocket(url));
    let socket: SyncSocket;
    try {
      socket = createSocket(this.#options.url);
    } catch {
      this.#offline("NETWORK_INTERRUPTED", true);
      return;
    }
    this.#socket = socket;
    socket.binaryType = "arraybuffer";
    socket.onopen = () => {
      if (this.#socket !== socket) return;
      this.#state = "HANDSHAKING";
      this.#publish();
    };
    socket.onmessage = (event) => {
      if (this.#socket !== socket) return;
      this.#receive(event.data);
    };
    socket.onclose = (event) => {
      if (this.#socket !== socket) return;
      this.#handleClose(event);
    };
  }

  #receive(data: unknown): void {
    try {
      if (!(data instanceof ArrayBuffer))
        throw new Error("Expected binary frame");
      const frame = decodeFrame(data);
      if (this.#state === "HANDSHAKING") {
        if (
          frame.type !== FrameType.CTRL ||
          frame.message.type !== "SESSION_READY"
        ) {
          throw new Error("Expected session metadata");
        }
        this.#ready(frame.message);
        return;
      }
      if (this.#state !== "CONNECTED") return;
      switch (frame.type) {
        case FrameType.SYNC:
          if (this.#chunks.active) throw new Error("Interrupted sync transfer");
          this.#onSync(frame);
          break;
        case FrameType.SYNC_CHUNK: {
          const complete = this.#chunks.add(frame);
          if (complete) this.#onSync(complete);
          break;
        }
        case FrameType.SYNC_ACK:
          this.#ack(frame.ackedSeq);
          break;
        case FrameType.CTRL:
          this.#onControl(frame.message);
          break;
        case FrameType.AWARENESS:
          this.#options.onAwareness?.(frame.payload);
          break;
      }
    } catch {
      this.#reject(ErrorCode.PROTOCOL_ERROR);
    }
  }

  #ready(message: Extract<ControlMessage, { type: "SESSION_READY" }>): void {
    if (message.schemaVersion !== schemaVersion) {
      this.#reject("SCHEMA_UNSUPPORTED");
      return;
    }
    this.#requestSnapshot();
    if (this.#offlineUpdates.length) {
      this.#outbox.push(writeUpdate(Y.mergeUpdates(this.#offlineUpdates)));
      this.#offlineUpdates = [];
    }
    this.#state = "CONNECTED";
    this.#isStorageFull = message.isStorageFull;
    this.#issue = undefined;
    this.#retryAttempt = 0;
    this.#publish();
    this.#pump();
  }

  #requestSnapshot(): void {
    this.#outbox.push({
      payload: encoding.encode((encoder) =>
        sync.writeSyncStep1(encoder, this.#doc),
      ),
      isWrite: false,
    });
  }

  #onSync(frame: SyncFrame): void {
    if (frame.clientSeq !== 0) throw new Error("Invalid server sequence");
    const decoder = decoding.createDecoder(frame.payload);
    const type = decoding.readVarUint(decoder);
    const length = decoding.readVarUint(decoder);
    if (decoder.pos + length !== frame.payload.byteLength)
      throw new Error("Invalid sync payload");
    const data = frame.payload.subarray(decoder.pos);
    if (type === sync.messageYjsSyncStep1) {
      this.#outbox.push({
        payload: encoding.encode((encoder) =>
          sync.writeSyncStep2(encoder, this.#doc, data),
        ),
        isWrite: true,
      });
      this.#pump();
      return;
    }
    if (type !== sync.messageYjsSyncStep2 && type !== sync.messageYjsUpdate) {
      throw new Error("Unknown sync message");
    }
    Y.applyUpdate(this.#doc, data, REMOTE_SYNC);
    if (type === sync.messageYjsSyncStep2) {
      this.#hasLoadedSnapshot = true;
      this.#publish();
    }
  }

  #onControl(message: ControlMessage): void {
    switch (message.type) {
      case "ROOM_STORAGE_FULL":
        this.#isStorageFull = true;
        if (this.#issue === ErrorCode.STORAGE_CAPACITY_EXCEEDED)
          this.#issue = undefined;
        break;
      case "ROOM_WRITABLE":
        this.#isStorageFull = false;
        if (this.#issue === ErrorCode.STORAGE_CAPACITY_EXCEEDED)
          this.#issue = undefined;
        break;
      case "STORAGE_CAPACITY_EXCEEDED":
        this.#isStorageFull = true;
        this.#issue = ErrorCode.STORAGE_CAPACITY_EXCEEDED;
        break;
      case "SESSION_READY":
        throw new Error("Unexpected session metadata");
    }
    this.#publish();
  }

  #onLocalUpdate = (update: Uint8Array, origin: unknown): void => {
    if (origin === REMOTE_SYNC || this.#destroyed) return;
    this.#setUnsynced(true);
    if (this.#state === "CONNECTED") this.#outbox.push(writeUpdate(update));
    else this.#offlineUpdates.push(update);
    this.#publish();
    this.#pump();
  };

  #pump(): void {
    const socket = this.#socket;
    if (this.#sending || !socket || this.#state !== "CONNECTED") return;
    this.#sending = true;
    try {
      while (this.#socket === socket && this.#state === "CONNECTED") {
        const next = this.#outbox.shift();
        if (!next) break;
        if (next.payload.byteLength > MAX_SYNC_PAYLOAD_BYTES) {
          this.#recover("LOCAL_PAYLOAD_TOO_LARGE");
          break;
        }
        const seq = next.isWrite ? ++this.#lastSentSeq : 0;
        if (next.update) this.#unacked.set(seq, next.update);
        this.#transferId = (this.#transferId + 1) >>> 0;
        for (const fragment of encodeSyncFrames(
          next.payload,
          seq,
          this.#transferId,
        )) {
          if (!this.#sendBytes(socket, fragment)) break;
        }
      }
    } finally {
      this.#sending = false;
    }
    this.#clearConfirmedChanges();
  }

  #sendBytes(socket: SyncSocket, frame: Uint8Array): boolean {
    if (this.#socket !== socket || this.#state !== "CONNECTED") return false;
    try {
      if (socket.readyState !== WebSocket.OPEN)
        throw new Error("Socket is closed");
      socket.send(frame);
      return true;
    } catch {
      this.#offline("NETWORK_INTERRUPTED", true);
      return false;
    }
  }

  #ack(sequence: number): void {
    if (sequence > this.#lastSentSeq)
      throw new Error("Unexpected acknowledgement");
    if (sequence <= this.#lastAckedSeq) return;
    this.#lastAckedSeq = sequence;
    for (const sent of this.#unacked.keys()) {
      if (sent <= sequence) this.#unacked.delete(sent);
    }
    this.#clearConfirmedChanges();
    this.#publish();
  }

  #clearConfirmedChanges(): void {
    if (
      this.#state === "CONNECTED" &&
      this.#outbox.length === 0 &&
      this.#offlineUpdates.length === 0 &&
      this.#lastAckedSeq >= this.#lastSentSeq
    )
      this.#setUnsynced(false);
  }

  #handleClose(event: CloseEvent): void {
    switch (event.code) {
      case WsCloseCode.NORMAL_CLOSURE:
        this.#offline(ErrorCode.NORMAL_CLOSURE, false);
        return;
      case WsCloseCode.SERVER_SHUTDOWN:
        this.#offline(ErrorCode.SERVER_SHUTDOWN, true);
        return;
      case WsCloseCode.ABNORMAL_CLOSURE:
        this.#offline("NETWORK_INTERRUPTED", true);
        return;
      case WsCloseCode.ROOM_STORAGE_FULL:
        this.#recover(
          event.reason === ErrorCode.STORAGE_CAPACITY_EXCEEDED
            ? ErrorCode.STORAGE_CAPACITY_EXCEEDED
            : ErrorCode.ROOM_STORAGE_FULL,
        );
        return;
      case WsCloseCode.ROOM_NOT_FOUND:
        this.#reject(ErrorCode.ROOM_NOT_FOUND);
        return;
      case WsCloseCode.ROOM_FULL:
        this.#reject(ErrorCode.ROOM_FULL);
        return;
      case WsCloseCode.IP_ROOM_CONN_LIMIT:
        this.#reject(
          event.reason === ErrorCode.IP_GLOBAL_CONN_LIMIT
            ? ErrorCode.IP_GLOBAL_CONN_LIMIT
            : ErrorCode.IP_ROOM_CONN_LIMIT,
        );
        return;
      case WsCloseCode.SERVER_BUSY:
        this.#reject(ErrorCode.SERVER_BUSY);
        return;
      case WsCloseCode.PROTOCOL_ERROR:
        this.#reject(
          event.reason === ErrorCode.RATE_LIMITED
            ? ErrorCode.RATE_LIMITED
            : ErrorCode.PROTOCOL_ERROR,
        );
        return;
      case WsCloseCode.PAYLOAD_TOO_LARGE:
        this.#reject(ErrorCode.PAYLOAD_TOO_LARGE);
        return;
      default:
        this.#reject("CONNECTION_CLOSED");
    }
  }

  #offline(issue: SyncIssue, reconnect: boolean): void {
    this.#savePendingWrites();
    this.#detachSocket();
    this.#state = "OFFLINE";
    this.#issue = issue;
    this.#publish();
    if (!reconnect || this.#destroyed || this.#cancelRetry) return;
    const base = Math.min(8000, 500 * 2 ** this.#retryAttempt);
    this.#retryAttempt++;
    const random = this.#options.random ?? Math.random;
    const delay = Math.round(base * (0.75 + 0.5 * random()));
    this.#cancelRetry = browserTimers.setTimeout(() => {
      this.#cancelRetry = undefined;
      if (!this.#destroyed) this.#connect();
    }, delay);
  }

  #reject(issue: SyncIssue): void {
    this.#savePendingWrites();
    this.#detachSocket();
    this.#state = "REJECTED";
    this.#issue = issue;
    this.#publish();
  }

  #recover(reason: RecoveryReason): void {
    this.#detachSocket();
    this.#clearWrites();
    this.#setUnsynced(false);
    this.#hasLoadedSnapshot = false;
    this.#isStorageFull = true;
    this.#state = "OFFLINE";
    this.#issue = undefined;
    this.#retryAttempt = 0;

    const previous = this.#doc;
    previous.off("update", this.#onLocalUpdate);
    let fresh = new Y.Doc();
    while (fresh.clientID === previous.clientID) {
      fresh.destroy();
      fresh = new Y.Doc();
    }
    this.#doc = fresh;
    fresh.on("update", this.#onLocalUpdate);
    previous.destroy();
    this.#options.onRecovery?.(reason, fresh);
    if (!this.#destroyed) this.#connect();
  }

  #savePendingWrites(): void {
    const unsent: Uint8Array[] = [];
    for (const message of this.#outbox) {
      if (message.update) unsent.push(message.update);
    }
    this.#offlineUpdates = [
      ...this.#unacked.values(),
      ...unsent,
      ...this.#offlineUpdates,
    ];
    this.#outbox.length = 0;
    this.#unacked.clear();
    this.#lastSentSeq = 0;
    this.#lastAckedSeq = 0;
  }

  #clearWrites(): void {
    this.#outbox.length = 0;
    this.#unacked.clear();
    this.#offlineUpdates = [];
    this.#lastSentSeq = 0;
    this.#lastAckedSeq = 0;
  }

  #detachSocket(): void {
    const socket = this.#socket;
    this.#socket = undefined;
    this.#chunks.clear();
    if (!socket) return;
    socket.onopen = null;
    socket.onmessage = null;
    socket.onclose = null;
    if (socket.readyState < WebSocket.CLOSING) socket.close();
  }

  #beforeUnload = (event: BeforeUnloadEvent): void => {
    event.preventDefault();
    event.returnValue = true;
  };

  #setUnsynced(value: boolean): void {
    if (this.#hasUnsyncedChanges === value) return;
    this.#hasUnsyncedChanges = value;
    if (value) window.addEventListener("beforeunload", this.#beforeUnload);
    else window.removeEventListener("beforeunload", this.#beforeUnload);
  }

  #publish(): void {
    this.#options.onStatus?.(this.status);
  }
}
