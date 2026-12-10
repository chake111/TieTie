import pino from "pino";
import { createApp, shutdown } from "./app.js";
import { readConfig } from "./config.js";
import { openStore } from "./storage.js";

const logger = pino();
async function start() {
  const config = readConfig(process.env);
  const app = createApp(config, openStore(config.dataDir), logger);
  let closing = false;
  const stop = () => {
    if (closing) return;
    closing = true;
    shutdown(app).catch(() => {
      logger.error({ event: "shutdown_failed" });
      process.exitCode = 1;
    });
  };
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
  try {
    await app.listen({ host: "0.0.0.0", port: config.port });
  } catch (error) {
    await app.close();
    throw error;
  }
}
start().catch(() => {
  logger.fatal({ event: "startup_failed", code: "START_FAILED" });
  process.exitCode = 1;
});
