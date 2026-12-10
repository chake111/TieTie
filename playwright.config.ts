import { fileURLToPath } from "node:url";
import { defineConfig } from "@playwright/test";

const port = 4173;
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: "./tests/e2e",
  outputDir: ".local/playwright-results",
  use: { baseURL, browserName: "chromium" },
  webServer: {
    command: "pnpm build && pnpm --filter @tietie/server start",
    url: `${baseURL}/readyz`,
    env: {
      NODE_ENV: "test",
      PORT: String(port),
      PUBLIC_ORIGIN: baseURL,
      DATA_DIR: fileURLToPath(
        new URL("./.local/playwright-data/", import.meta.url),
      ),
    },
  },
});
