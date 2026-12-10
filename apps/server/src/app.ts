import { randomBytes, createHash } from "node:crypto";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import Fastify, { LogController } from "fastify";
import fastifyStatic from "@fastify/static";
import pino, { type Logger } from "pino";
import type Database from "better-sqlite3";
import type { readConfig } from "./config.js";
import { checkpointDatabase } from "./storage/migrations.js";

export function createApp(
  config: ReturnType<typeof readConfig>,
  db: Database.Database,
  logger: Logger = pino(),
) {
  const salt = randomBytes(32);
  const app = Fastify({
    loggerInstance: logger,
    logController: new LogController({ disableRequestLogging: true }),
  });
  const csp = `default-src 'self'; script-src 'self'; style-src 'self'; style-src-attr 'none'; img-src 'self' data:; font-src 'self'; connect-src 'self' ${config.wsOrigin}; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'`;
  let stopping = false;
  app.addHook("preClose", async () => {
    stopping = true;
  });
  app.addHook("onClose", async () => {
    if (!db.open) return;
    try {
      checkpointDatabase(db);
    } finally {
      db.close();
    }
  });
  app.addHook("onRequest", async (_request, reply) => {
    reply
      .header("Referrer-Policy", "no-referrer")
      .header("X-Content-Type-Options", "nosniff")
      .header("Content-Security-Policy", csp)
      .header("Cache-Control", "no-store");
  });
  app.addHook("onResponse", async (request, reply) => {
    const match =
      /^\/(?:r|ws|api\/rooms)\/([A-Za-z0-9_-]{16,64})(?:[/?]|$)/.exec(
        request.url,
      );
    const roomHash = match?.[1]
      ? createHash("sha256")
          .update(match[1])
          .update(salt)
          .digest("hex")
          .slice(0, 10)
      : null;
    request.log.info({
      event: "http_response",
      roomHash,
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
  app.get("/healthz", async () => ({ status: "ok" }));
  app.get("/readyz", async (_request, reply) => {
    try {
      if (!stopping && db.prepare("SELECT count(*) FROM sqlite_schema").get()) {
        return { status: "ready", activeRooms: 0 };
      }
    } catch {
      app.log.warn({ event: "readiness_failed", code: "SQLITE_UNAVAILABLE" });
    }
    return reply.code(503).send({ status: "unavailable" });
  });
  app.get("/api/config", async () => config.instance);
  const webRoot = fileURLToPath(new URL("../../web/dist/", import.meta.url));
  app.register(fastifyStatic, {
    root: webRoot,
    prefix: "/assets/",
    serve: false,
  });
  app.get("/assets/*", (req, reply) =>
    reply.sendFile((req.params as { "*": string })["*"], `${webRoot}/assets`),
  );
  for (const url of ["/", "/r/:roomId"])
    app.get(url, (_req, reply) => reply.sendFile("index.html"));
  return app;
}

export async function shutdown(app: ReturnType<typeof createApp>) {
  const start = performance.now();
  await app.close();
  app.log.info({
    event: "shutdown",
    durationMs: performance.now() - start,
    code: "OK",
  });
}
