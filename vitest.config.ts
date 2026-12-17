import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@tietie/shared": fileURLToPath(
        new URL("./packages/shared/src/index.ts", import.meta.url),
      ),
    },
  },
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: "node",
          include: [
            "{apps/server,packages}/**/src/**/*.test.{ts,tsx}",
            "scripts/*.test.mjs",
          ],
        },
      },
      {
        extends: true,
        test: {
          name: "web",
          css: { include: [/tokens\.css/] },
          include: ["apps/web/src/**/*.test.{ts,tsx}"],
          environment: "jsdom",
        },
      },
    ],
  },
});
