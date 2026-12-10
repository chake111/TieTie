import { fileURLToPath } from "node:url";
import type Database from "better-sqlite3";
import type { FastifyInstance } from "fastify";
import fastifyStatic from "@fastify/static";
import { ErrorCode, type InstanceConfig } from "@tietie/shared";
import { hashRoomIdForLog } from "../logger.js";
import type { RoomManager } from "../rooms/room-manager.js";

export function registerRoutes(
  app: FastifyInstance,
  db: Database.Database,
  rooms: RoomManager,
  instance: InstanceConfig,
): void {
  app.get("/healthz", async () => ({ status: "ok" }));
  app.get("/readyz", async (_request, reply) => {
    try {
      if (
        !rooms.stopping &&
        db.prepare("SELECT count(*) FROM sqlite_schema").get()
      ) {
        return { status: "ready", activeRooms: rooms.activeRooms };
      }
    } catch {
      app.log.warn({ event: "readiness_failed", code: "SQLITE_UNAVAILABLE" });
    }
    return reply.code(503).send({ status: "unavailable" });
  });
  app.get("/api/config", async () => instance);
  app.post("/api/rooms", async (request, reply) => {
    if (rooms.stopping)
      return reply.code(503).send({ code: ErrorCode.SERVER_SHUTDOWN });
    const { id, title, createdAt } = rooms.createRoom();
    request.log.info({
      event: "room_created",
      roomHash: hashRoomIdForLog(id),
      connId: request.id,
      durationMs: reply.elapsedTime,
      code: 201,
    });
    return reply.code(201).send({ roomId: id, title, createdAt });
  });
  // Validate the full ID in describeRoom, including IDs over the router's param limit.
  app.get<{ Params: { "*": string } }>(
    "/api/rooms/*",
    async (request, reply) => {
      const room = rooms.describeRoom(request.params["*"]);
      if (!room)
        return reply.code(404).send({ code: ErrorCode.ROOM_NOT_FOUND });
      return room;
    },
  );

  const webRoot = fileURLToPath(new URL("../../../web/dist/", import.meta.url));
  app.register(fastifyStatic, {
    root: webRoot,
    prefix: "/assets/",
    serve: false,
  });
  app.get<{ Params: { "*": string } }>("/assets/*", (req, reply) =>
    reply.sendFile(req.params["*"], `${webRoot}/assets`),
  );
  for (const url of ["/", "/r/:roomId"]) {
    app.get(url, (_request, reply) => reply.sendFile("index.html"));
  }
}
