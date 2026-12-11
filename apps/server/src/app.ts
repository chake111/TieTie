import { performance } from "node:perf_hooks";
import Fastify, { LogController, type FastifyBaseLogger } from "fastify";
import pino from "pino";
import type Database from "better-sqlite3";
import { systemClock, type Clock } from "./clock.js";
import type { readConfig } from "./config.js";
import { registerRoutes } from "./http/routes.js";
import { hashRoomFromRequestPath, hashRoomIdForLog } from "./logger.js";
import { RoomManager } from "./rooms/room-manager.js";
import { TtlSweeper } from "./rooms/ttl-sweeper.js";
import { buildSecurityHeaders } from "./security/headers.js";
import { createIpKey } from "./security/ip-key.js";
import { RateLimits } from "./security/rate-limiter.js";
import { SqliteRoomStore } from "./storage/sqlite-store.js";
import { WsGateway } from "./ws/ws-gateway.js";

export function createApp(
  config: ReturnType<typeof readConfig>,
  db: Database.Database,
  logger: FastifyBaseLogger = pino(),
  clock: Clock = systemClock,
) {
  const app = Fastify({
    loggerInstance: logger,
    logController: new LogController({ disableRequestLogging: true }),
  });
  const store = new SqliteRoomStore(db, clock);
  const rooms = new RoomManager(
    store,
    config,
    clock,
    (roomId) => {
      app.log.error({
        event: "room_storage_failed",
        roomHash: hashRoomIdForLog(roomId),
        code: "SQLITE_WRITE_FAILED",
      });
    },
    () => gateway.publishSiteStorage(),
  );
  const ipKey = createIpKey(config.trustedProxyCidrs);
  const limits = new RateLimits(config, clock);
  const gateway = new WsGateway(
    app.server,
    rooms,
    config,
    clock,
    app.log,
    ipKey,
    limits,
  );
  app.decorate("roomManager", rooms);
  const sweeper = new TtlSweeper(rooms, config, clock, (removed) => {
    if (removed === undefined)
      app.log.warn({ event: "ttl_sweep_failed", code: "SQLITE_WRITE_FAILED" });
    else app.log.info({ event: "ttl_rooms_removed", code: "OK", removed });
  });
  app.addHook("onReady", async () => sweeper.start());
  app.addHook("preClose", async () => {
    sweeper.stop();
    rooms.beginShutdown();
    await gateway.close();
  });
  app.addHook("onClose", async () => {
    try {
      // A held lock should not keep shutdown waiting on successive rooms.
      if (db.open) db.pragma("busy_timeout = 0");
      rooms.close();
      if (db.open) store.checkpoint();
    } finally {
      if (db.open) db.close();
    }
  });

  const headers = buildSecurityHeaders(config.wsOrigin, config.frameAncestors);
  app.addHook("onRequest", async (_request, reply) => {
    reply.headers(headers);
  });
  app.addHook("onResponse", async (request, reply) => {
    request.log.info({
      event: "http_response",
      roomHash: hashRoomFromRequestPath(request.url),
      connId: request.id,
      durationMs: reply.elapsedTime,
      code: reply.statusCode,
    });
  });
  app.setErrorHandler<{
    statusCode?: number;
    headers?: Record<string, string>;
  }>((error, request, reply) => {
    const status = error.statusCode;
    if (
      typeof status === "number" &&
      Number.isInteger(status) &&
      status >= 400 &&
      status < 500
    ) {
      const range = error.headers?.["Content-Range"];
      if (status === 416 && range) reply.header("Content-Range", range);
      return reply.code(status).send({ code: "REQUEST_ERROR" });
    }
    request.log.error({
      event: "http_error",
      connId: request.id,
      code: "INTERNAL_ERROR",
    });
    return reply.code(500).send({ code: "INTERNAL_ERROR" });
  });
  app.setNotFoundHandler((_request, reply) =>
    reply.code(404).send({ code: "NOT_FOUND" }),
  );
  registerRoutes(app, db, rooms, config.instance, ipKey, limits);
  return app;
}

export async function shutdown(app: ReturnType<typeof createApp>) {
  const start = performance.now();
  app.getDecorator<RoomManager>("roomManager").beginShutdown();
  await app.close();
  app.log.info({
    event: "shutdown",
    durationMs: performance.now() - start,
    code: "OK",
  });
}
