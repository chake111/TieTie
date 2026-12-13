import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { brotliCompressSync, gzipSync } from "node:zlib";
import Fastify from "fastify";
import { expect, it } from "vitest";
import { registerWebRoutes } from "./routes.js";

it("serves precompressed assets under the original URL and keeps HTML private", async () => {
  const root = mkdtempSync(join(tmpdir(), "tietie-assets-"));
  const js = Buffer.from("export const value = 123;\n");
  const br = brotliCompressSync(js);
  const gz = gzipSync(js);
  const css = Buffer.from(".sample { color: orange }");
  const app = Fastify();
  try {
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- Test-owned temporary root.
    mkdirSync(join(root, "assets"));
    for (const [name, bytes] of Object.entries({
      "index.html": "<main></main>",
      "index.html.br": "ignored",
      "assets/app-Abcd1234.js": js,
      "assets/app-Abcd1234.js.br": br,
      "assets/app-Abcd1234.js.gz": gz,
      "assets/app-Defg5678.css": css,
      "assets/app-Defg5678.css.gz": gzipSync(css),
      "assets/plain.js": js,
      "assets/orphan.js.br": br,
    })) {
      // eslint-disable-next-line security/detect-non-literal-fs-filename -- Fixed fixture names within the temporary root.
      writeFileSync(join(root, name), bytes);
    }
    app.addHook("onRequest", async (_request, reply) => {
      reply.header("cache-control", "no-store");
    });
    registerWebRoutes(app, root);

    const url = "/assets/app-Abcd1234.js";
    for (const [accept, encoding, payload] of [
      [undefined, undefined, js],
      ["identity", undefined, js],
      ["br;q=0, gzip;q=0", undefined, js],
      ["br;q=0, gzip;q=0, *;q=1", undefined, js],
      ["gzip;q=0, *", "br", br],
      ["gzip, deflate, br", "br", br],
      ["gzip, br;q=0", "gzip", gz],
      ["gzip;q=1, br;q=0.5", "gzip", gz],
    ] as const) {
      const res = await app.inject({
        url,
        headers: accept ? { "accept-encoding": accept } : {},
      });
      expect(res.statusCode).toBe(200);
      expect(res.rawPayload).toEqual(payload);
      expect(res.headers["content-type"]).toMatch(/javascript/);
      expect(res.headers["content-encoding"]).toBe(encoding);
      expect(Number(res.headers["content-length"])).toBe(payload.length);
      expect(res.headers.vary).toMatch(/accept-encoding/i);
      expect(res.headers["cache-control"]).toContain("immutable");
    }

    const headers = { "accept-encoding": "br, gzip" };
    const style = await app.inject({
      url: "/assets/app-Defg5678.css",
      headers,
    });
    expect(style.headers["content-type"]).toMatch(/^text\/css/);
    expect(style.headers["content-encoding"]).toBe("gzip");
    expect(style.rawPayload).toEqual(gzipSync(css));
    const plain = await app.inject({ url: "/assets/plain.js", headers });
    expect(plain.rawPayload).toEqual(js);
    expect(plain.headers["cache-control"]).not.toContain("immutable");
    expect(plain.headers.vary).toMatch(/accept-encoding/i);
    const range = await app.inject({
      url,
      headers: { ...headers, range: "bytes=999999999-" },
    });
    expect(range.statusCode).toBe(416);
    expect(range.headers["content-encoding"]).toBeUndefined();

    for (const path of [url + ".br", url + ".gz", "/assets/orphan.js"]) {
      expect((await app.inject({ url: path, headers })).statusCode).toBe(404);
    }
    for (const path of ["/", "/r/synthetic"]) {
      const html = await app.inject({ url: path, headers });
      expect(html.payload).toBe("<main></main>");
      expect(html.headers["cache-control"]).toBe("no-store");
      expect(html.headers["content-encoding"]).toBeUndefined();
      expect(html.headers.link).toBeUndefined();
    }

    const visit = { "sec-fetch-dest": "document" };
    const id = "synthetic_board_1";
    const invitation = await app.inject({
      url: `/r/${id}?ignored=true`,
      headers: visit,
    });
    expect(invitation.headers["cache-control"]).toBe("no-store");
    const preload = "; rel=preload; as=fetch; crossorigin=anonymous";
    expect(invitation.headers.link).toBe(
      `</api/config>${preload}, </api/rooms/${id}>${preload}`,
    );
    for (const url of ["/", "/r/short", `/r/${id}%2Cevil`, "/r/%41" + id]) {
      expect(
        (await app.inject({ url, headers: visit })).headers.link,
      ).toBeUndefined();
    }
    const preview = await app.inject({ url: `/r/${id}` });
    expect(preview.headers.link).toBeUndefined();
  } finally {
    await app.close();
    rmSync(root, { recursive: true, force: true });
  }
});
