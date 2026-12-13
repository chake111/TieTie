import { brotliCompressSync, gzipSync } from "node:zlib";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  build: {
    rolldownOptions: {
      output: {
        // Keep third-party code in the browser cache across UI-only releases.
        codeSplitting: {
          groups: [{ name: "vendor", test: /[\\/]node_modules[\\/]/ }],
        },
      },
    },
  },
  plugins: [
    react(),
    tailwindcss(),
    {
      name: "precompress-assets",
      apply: "build",
      generateBundle: {
        order: "post",
        handler(_options, bundle) {
          for (const file of Object.values(bundle)) {
            if (!/^assets\/.*\.(js|css)$/.test(file.fileName)) continue;
            const bytes = Buffer.from(
              file.type === "chunk" ? file.code : file.source,
            );
            for (const [suffix, source] of [
              [".br", brotliCompressSync(bytes)],
              [".gz", gzipSync(bytes, { level: 9 })],
            ] as const) {
              if (source.length >= bytes.length) continue;
              this.emitFile({
                type: "asset",
                fileName: file.fileName + suffix,
                source,
              });
            }
          }
        },
      },
    },
  ],
});
