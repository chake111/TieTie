import type { IncomingMessage, Server } from "node:http";
import type { Duplex } from "node:stream";
import type { FastifyBaseLogger } from "fastify";
import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import WebSocket, { WebSocketServer } from "ws";
import * as sync from "y-protocols/sync";
import {
  ChunkReassembler,
  CURSOR_QUERY,
  decodeFrame,
  encodeFrame,
  encodeSyncFrames,
  ErrorCode,
  FrameType,
  isRoomId,
  MAX_WS_FRAME_BYTES,
  schemaVersion,
  WsCloseCode,
  type CursorFrame,
  type ProtocolFrame,
  type SyncFrame,
} from "@tietie/shared";
import type { Clock } from "../clock.js";
import type { readConfig } from "../config.js";
import { hashRoomIdForLog } from "../logger.js";
import type { ActiveRoom, RoomManager } from "../rooms/room-manager.js";
import { isAllowedWsOrigin } from "../security/headers.js";
import type { createIpKey } from "../security/ip-key.js";
import {
  retrySeconds,
  type RateLimits,
  type TokenBucket,
} from "../security/rate-limiter.js";
import {
  encodeAwarenessRemoval,
  fullPresenceFrame,
  readAwarenessUpdate,
  type Presence,
} from "./awareness-state.js";
import { SnapshotReplies } from "./snapshot-replies.js";

const WS_PATH = "/ws/";
const PING_INTERVAL_MS = 5_000;
const PONG_DEADLINE_MS = 12_000;
const SHUTDOWN_GRACE_MS = 1_000;
const SERVER_BUILD_ID = "tietie-sync-2";

interface Session {
  readonly id: number;
  readonly socket: WebSocket;
  readonly room: ActiveRoom;
  readonly chunks: ChunkReassembler;
  readonly awarenessBucket: TokenBucket;
  readonly cursorFrames: boolean;
  readonly syncBucket: TokenBucket;
  presence?: Presence;
  lastSequence: number;
  receivedStep1: boolean;
  closing: boolean;
  cancelPing?: () => void;
  cancelDeadline?: () => void;
}

function rawBytes(data: WebSocket.RawData): Uint8Array {
  if (Array.isArray(data)) return Buffer.concat(data);
  return data instanceof Uint8Array ? data : new Uint8Array(data);
}

function readSyncPayload(payload: Uint8Array) {
  const decoder = decoding.createDecoder(payload);
  const type = decoding.readVarUint(decoder);
  const length = decoding.readVarUint(decoder);
  if (decoder.pos + length !== payload.byteLength)
    throw new RangeError("Invalid sync payload");
  return { type, data: payload.subarray(decoder.pos) };
}

function rejectUpgrade(
  socket: Duplex,
  status: "403 Forbidden" | "404 Not Found" | "429 Too Many Requests",
  retryAfterSec?: number,
) {
  socket.once("error", () => socket.destroy());
  const retry =
    retryAfterSec === undefined ? "" : `Retry-After: ${retryAfterSec}\r\n`;
  socket.end(
    `HTTP/1.1 ${status}\r\nConnection: close\r\n${retry}Content-Length: 0\r\n\r\n`,
  );
}

export class WsGateway {
  readonly #wss = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_WS_FRAME_BYTES,
    perMessageDeflate: {
      serverNoContextTakeover: true,
      clientNoContextTakeover: true,
      threshold: 4_096,
      zlibDeflateOptions: { level: 5 },
      concurrencyLimit: 4,
    },
  });
  readonly #sessions = new Map<object, Session>();
  readonly #snapshots: SnapshotReplies;
  #nextId = 0;
  #transferId = 0;
  #siteStorageAnnounced = false;
  #closing: Promise<void> | undefined;

  constructor(
    private readonly server: Server,
    private readonly rooms: RoomManager,
    private readonly config: ReturnType<typeof readConfig>,
    private readonly clock: Clock,
    private readonly logger: FastifyBaseLogger,
    private readonly ipKey: ReturnType<typeof createIpKey>,
    private readonly limits: RateLimits,
  ) {
    this.#snapshots = new SnapshotReplies(clock);
    server.on("upgrade", this.#upgrade);
  }

  close(): Promise<void> {
    this.#closing ??= new Promise((resolve) => {
      this.#snapshots.clear();
      for (const socket of this.#wss.clients) {
        const session = this.#sessions.get(socket);
        if (session)
          this.#closeSession(
            session,
            WsCloseCode.SERVER_SHUTDOWN,
            ErrorCode.SERVER_SHUTDOWN,
          );
        else if (socket.readyState === WebSocket.OPEN)
          socket.close(WsCloseCode.SERVER_SHUTDOWN, ErrorCode.SERVER_SHUTDOWN);
      }
      const cancel = this.clock.setTimeout(() => {
        for (const socket of this.#wss.clients) socket.terminate();
      }, SHUTDOWN_GRACE_MS);
      this.#wss.close(() => {
        cancel();
        this.server.off("upgrade", this.#upgrade);
        resolve();
      });
    });
    return this.#closing;
  }

  publishSiteStorage(): boolean {
    const full = this.rooms.siteStorageFull;
    if (this.#siteStorageAnnounced === full) return false;
    this.#siteStorageAnnounced = full;
    for (const session of this.#sessions.values()) {
      this.#sendBinary(session, this.#storageFrame(session, full));
    }
    return true;
  }

  #upgrade = (request: IncomingMessage, socket: Duplex, head: Buffer): void => {
    const [path, query] = (request.url ?? "").split("?", 2);
    if (!path?.startsWith(WS_PATH)) {
      rejectUpgrade(socket, "404 Not Found");
      return;
    }
    const roomId = path.slice(WS_PATH.length);
    if (
      !isAllowedWsOrigin(request.headers.origin, this.config.allowedOrigins)
    ) {
      this.#logRejection(roomId, 403);
      rejectUpgrade(socket, "403 Forbidden");
      return;
    }
    const ipKey = this.ipKey(
      request.socket.remoteAddress,
      request.headers["x-real-ip"],
    );
    const delay = this.limits.handshakeDelay(ipKey);
    if (delay > 0) {
      this.#logRejection(roomId, 429);
      rejectUpgrade(socket, "429 Too Many Requests", retrySeconds(delay));
      return;
    }
    this.#wss.handleUpgrade(request, socket, head, (ws) =>
      this.#accept(ws, roomId, ipKey, query === CURSOR_QUERY),
    );
  };

  #accept(
    socket: WebSocket,
    roomId: string,
    ipKey: string,
    cursorFrames: boolean,
  ): void {
    // ws already closes the transport for invalid framing, including 1009.
    socket.on("error", () => {});
    try {
      const result = this.rooms.connect(roomId, socket, ipKey);
      if (!result.ok) {
        const close = WsCloseCode[result.code];
        this.#logRejection(roomId, close);
        socket.close(close, result.code);
        return;
      }
      const room = result.room;
      const session: Session = {
        id: ++this.#nextId,
        socket,
        room,
        cursorFrames,
        ...this.limits.sessionBuckets(),
        closing: false,
        lastSequence: 0,
        receivedStep1: false,
        chunks: new ChunkReassembler(this.clock, () =>
          this.#closeProtocol(session),
        ),
      };
      this.#sessions.set(socket, session);
      socket.once("close", () => this.#disconnect(session));
      socket.on("message", (data, binary) =>
        this.#onMessage(session, data, binary),
      );
      socket.on("pong", () => {
        if (!session.closing) this.#refreshHeartbeat(session);
      });
      this.#refreshHeartbeat(session);
      this.#schedulePing(session);
      const description = this.rooms.describeRoom(roomId);
      if (!description) throw new Error("Room metadata unavailable");
      this.#send(session, {
        type: FrameType.CTRL,
        message: {
          type: "SESSION_READY",
          isStorageFull: description.isStorageFull,
          storageBytes: description.storageBytes,
          maxRoomStorageBytes: this.config.instance.maxRoomStorageBytes,
          schemaVersion,
          serverBuildId: SERVER_BUILD_ID,
          ...(cursorFrames && { cursorFrames: true }),
        },
      });
      this.#sendSync(
        session,
        encoding.encode((encoder) => sync.writeSyncStep1(encoder, room.doc)),
      );
      if (!this.publishSiteStorage() && this.rooms.siteStorageFull)
        this.#sendBinary(session, this.#storageFrame(session, true));
      for (const other of this.#peers(session)) {
        if (other.presence && !other.presence.isRemoval)
          this.#sendBinary(session, fullPresenceFrame(other.presence));
      }
      this.logger.info({
        event: "ws_connected",
        roomHash: hashRoomIdForLog(roomId),
        connId: session.id,
        code: "SESSION_READY",
      });
    } catch {
      this.#logRejection(roomId, 1011);
      const session = this.#sessions.get(socket);
      if (session) this.#closeSession(session, 1011, "INTERNAL_ERROR");
      else socket.close(1011, "INTERNAL_ERROR");
    }
  }

  #onMessage(session: Session, data: WebSocket.RawData, binary: boolean): void {
    if (session.closing) return;
    try {
      if (!binary) throw new RangeError("Expected binary frame");
      const bytes = rawBytes(data);
      const now = this.clock.now();
      const kind = bytes.at(0);
      if (
        (kind === FrameType.AWARENESS || kind === FrameType.CURSOR) &&
        session.awarenessBucket.take(now) > 0
      )
        return;
      if (
        (kind === FrameType.SYNC || kind === FrameType.SYNC_CHUNK) &&
        session.syncBucket.take(now) > 0
      ) {
        this.#closeSession(
          session,
          WsCloseCode.RATE_LIMITED,
          ErrorCode.RATE_LIMITED,
        );
        return;
      }
      const frame = decodeFrame(bytes);
      switch (frame.type) {
        case FrameType.SYNC:
          if (session.chunks.active)
            throw new RangeError("Sync transfer in progress");
          this.#onSync(session, frame);
          break;
        case FrameType.SYNC_CHUNK: {
          const complete = session.chunks.add(frame);
          if (complete) this.#onSync(session, complete);
          break;
        }
        case FrameType.AWARENESS:
          if (!this.#onAwareness(session, frame.payload)) return;
          break;
        case FrameType.CURSOR:
          if (!session.cursorFrames)
            throw new RangeError("Unexpected cursor frame");
          if (!this.#onCursor(session, frame, bytes)) return;
          break;
        default:
          throw new RangeError("Unexpected client frame");
      }
      if (!session.closing) this.#refreshHeartbeat(session);
    } catch {
      this.#closeProtocol(session);
    }
  }

  #onSync(session: Session, frame: SyncFrame): void {
    const { type, data } = readSyncPayload(frame.payload);
    const wasFull = session.room.fullStorageBytes !== undefined;
    if (type === sync.messageYjsSyncStep1) {
      if (frame.clientSeq !== 0)
        throw new RangeError("Invalid handshake sequence");
      this.#sendSync(
        session,
        this.#snapshots.encode(session.room.doc, data),
        !session.receivedStep1,
      );
      if (session.receivedStep1) {
        try {
          this.rooms.recheckStorage(session.room);
        } catch {
          this.#closeStorageError(session);
          return;
        }
        this.publishSiteStorage();
        this.#publishStorage(
          session,
          wasFull && session.room.fullStorageBytes === undefined,
        );
      }
      session.receivedStep1 = true;
      return;
    }
    if (
      (type !== sync.messageYjsSyncStep2 && type !== sync.messageYjsUpdate) ||
      frame.clientSeq <= session.lastSequence
    )
      throw new RangeError("Invalid write sequence");

    let code: ReturnType<RoomManager["applyUpdate"]>;
    try {
      code = this.rooms.applyUpdate(session.room, data);
    } catch {
      this.#closeStorageError(session);
      return;
    }
    if (code) {
      if (code === ErrorCode.ROOM_STORAGE_FULL) {
        this.#publishStorage(session, !wasFull);
      }
      if (code === ErrorCode.STORAGE_CAPACITY_EXCEEDED) {
        if (!this.publishSiteStorage() || !this.rooms.siteStorageFull)
          this.#sendBinary(session, this.#storageFrame(session, true));
      }
      // eslint-disable-next-line security/detect-object-injection -- the room manager returns a closed set of error codes.
      this.#closeSession(session, WsCloseCode[code], code);
      return;
    }

    session.lastSequence = frame.clientSeq;
    const broadcast = encoding.encode((encoder) =>
      sync.writeUpdate(encoder, data),
    );
    const frames = this.#syncFrames(broadcast);
    for (const peer of this.#peers(session)) this.#sendFrames(peer, frames);
    if (wasFull && session.room.fullStorageBytes === undefined)
      this.#publishStorage(session, true);
    this.#send(session, {
      type: FrameType.SYNC_ACK,
      ackedSeq: frame.clientSeq,
      serverTimeMs: this.clock.now(),
    });
  }

  #publishStorage(session: Session, broadcast: boolean): void {
    const status = this.#storageFrame(session, this.rooms.siteStorageFull);
    if (broadcast)
      for (const peer of this.#peers(session)) this.#sendBinary(peer, status);
    this.#sendBinary(session, status);
  }

  #storageFrame(session: Session, siteFull: boolean): Uint8Array {
    const storageBytes = session.room.fullStorageBytes;
    return encodeFrame({
      type: FrameType.CTRL,
      message: siteFull
        ? { type: "STORAGE_CAPACITY_EXCEEDED" }
        : storageBytes === undefined
          ? { type: "ROOM_WRITABLE" }
          : { type: "ROOM_STORAGE_FULL", storageBytes },
    });
  }

  #onAwareness(session: Session, payload: Uint8Array): boolean {
    const update = readAwarenessUpdate(payload);
    if (!update) return false;
    const prior = session.presence;
    if (!prior) {
      if (update.isRemoval) return false;
      for (const connection of session.room.connections) {
        if (
          this.#sessions.get(connection)?.presence?.clientId === update.clientId
        )
          return false;
      }
    } else if (
      prior.clientId !== update.clientId ||
      update.clock < prior.clock ||
      (update.clock === prior.clock && (!update.isRemoval || prior.isRemoval))
    ) {
      return false;
    }
    const frame = encodeFrame({ type: FrameType.AWARENESS, payload });
    session.presence = {
      ...update,
      frame: update.isRemoval ? undefined : frame,
    };
    for (const peer of this.#peers(session)) this.#sendBinary(peer, frame);
    return true;
  }

  #onCursor(session: Session, cursor: CursorFrame, bytes: Uint8Array): boolean {
    const prior = session.presence;
    // A dropped full update must never attach a cursor to a stale selection.
    if (
      !prior?.base ||
      prior.clientId !== cursor.clientId ||
      prior.base.clock !== cursor.baseClock ||
      cursor.clock <= prior.clock
    )
      return false;
    const latest = { ...prior, clock: cursor.clock, cursor, frame: undefined };
    session.presence = latest;
    for (const peer of this.#peers(session))
      this.#sendBinary(
        peer,
        peer.cursorFrames ? bytes : fullPresenceFrame(latest),
      );
    return true;
  }

  *#peers(session: Session): Iterable<Session> {
    for (const connection of session.room.connections) {
      const peer = this.#sessions.get(connection);
      if (peer && peer !== session && !peer.closing) yield peer;
    }
  }

  #syncFrames(payload: Uint8Array): Uint8Array[] {
    this.#transferId = (this.#transferId + 1) >>> 0;
    return encodeSyncFrames(payload, 0, this.#transferId);
  }

  #sendSync(session: Session, payload: Uint8Array, compress = false): void {
    const frames = this.#syncFrames(payload);
    // ws queues uncompressed bytes while deflate runs. Use the plain path
    // when a single snapshot could trip backpressure on an idle socket.
    const canCompress =
      compress &&
      frames.reduce(
        (total, frame) => total + frame.byteLength,
        session.socket.bufferedAmount,
      ) <= this.config.maxWsBufferedBytes;
    this.#sendFrames(session, frames, canCompress);
  }

  #sendFrames(session: Session, frames: Uint8Array[], compress = false): void {
    // Queue all slices of one message synchronously before the next message.
    for (const frame of frames) {
      if (!this.#sendBinary(session, frame, compress)) break;
    }
  }

  #send(session: Session, frame: ProtocolFrame): void {
    this.#sendBinary(session, encodeFrame(frame));
  }

  #sendBinary(session: Session, bytes: Uint8Array, compress = false): boolean {
    if (session.closing || session.socket.readyState !== WebSocket.OPEN)
      return false;
    if (session.socket.bufferedAmount > this.config.maxWsBufferedBytes) {
      session.closing = true;
      session.socket.terminate();
      this.logger.info({
        event: "ws_backpressure",
        roomHash: hashRoomIdForLog(session.room.id),
        connId: session.id,
        code: WsCloseCode.ABNORMAL_CLOSURE,
      });
      return false;
    }
    // Opt in only for the first snapshot. ws sends plain frames when the
    // connection did not negotiate permessage-deflate.
    session.socket.send(bytes, { compress });
    return true;
  }

  #refreshHeartbeat(session: Session): void {
    session.cancelDeadline?.();
    session.cancelDeadline = this.clock.setTimeout(() => {
      session.closing = true;
      session.socket.terminate();
    }, PONG_DEADLINE_MS);
  }

  #schedulePing(session: Session): void {
    session.cancelPing = this.clock.setTimeout(() => {
      if (session.closing || session.socket.readyState !== WebSocket.OPEN)
        return;
      session.socket.ping();
      this.#schedulePing(session);
    }, PING_INTERVAL_MS);
  }

  #closeProtocol(session: Session): void {
    this.#closeSession(
      session,
      WsCloseCode.PROTOCOL_ERROR,
      ErrorCode.PROTOCOL_ERROR,
    );
  }

  #closeStorageError(session: Session): void {
    this.#logRejection(session.room.id, 1011);
    this.#closeSession(session, 1011, "INTERNAL_ERROR");
  }

  #closeSession(session: Session, code: number, reason: string): void {
    if (session.closing) return;
    session.closing = true;
    session.chunks.clear();
    session.cancelPing?.();
    session.cancelDeadline?.();
    session.socket.close(code, reason);
  }

  #disconnect(session: Session): void {
    session.closing = true;
    session.chunks.clear();
    session.cancelPing?.();
    session.cancelDeadline?.();
    this.#sessions.delete(session.socket);
    const presence = session.presence;
    if (presence && !presence.isRemoval) {
      const frame = encodeFrame({
        type: FrameType.AWARENESS,
        payload: encodeAwarenessRemoval(presence.clientId, presence.clock),
      });
      for (const peer of this.#peers(session)) this.#sendBinary(peer, frame);
    }
    this.rooms.disconnect(session.room, session.socket);
  }

  #logRejection(roomId: string, code: number): void {
    this.logger.info({
      event: "ws_rejected",
      roomHash: isRoomId(roomId) ? hashRoomIdForLog(roomId) : null,
      code,
    });
  }
}
