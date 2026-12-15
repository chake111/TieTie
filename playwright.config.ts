import { defineConfig } from "@playwright/test";

if (process.env.CODEX_THREAD_ID || process.env.CODEX_CI) {
  process.env.TIETIE_E2E_HEADLESS = "1";
}
if (process.env.TIETIE_E2E_HEADLESS === "1") {
  process.env.PLAYWRIGHT_HTML_OPEN = "never";
}

export default defineConfig({
  testDir: "./tests/e2e",
  outputDir: ".local/playwright-results",
  workers: 1,
  use: { browserName: "chromium" },
});
