import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/e2e",
  outputDir: ".local/playwright-results",
  workers: 1,
  use: { browserName: "chromium" },
});
