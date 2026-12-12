import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { execFileSync } from "node:child_process";
import { randomUUID, randomInt } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const project = "tietie-smoke-" + randomUUID().slice(0, 8);
const temp = mkdtempSync(join(tmpdir(), project));
const appEnv = join(temp, "app.env");
const base = [
  "compose",
  "--env-file",
  ".env.example",
  "-p",
  project,
  "-f",
  "deploy/docker-compose.yml",
];
const env = {
  ...process.env,
  COMPOSE_PROJECT_NAME: project,
  LOCAL_PORT: "0",
  INTERNAL_SUBNET: `10.253.${randomInt(1, 255)}.0/24`,
  APP_ENV_FILE: appEnv,
  PORT: "3000",
  SITE_ADDRESS: ":80",
  PUBLIC_ORIGIN: "http://localhost:8080",
};
function compose(args, capture = false, overrides = {}) {
  return execFileSync("docker", [...base, ...args], {
    env: { ...env, ...overrides },
    encoding: "utf8",
    stdio: capture ? ["ignore", "pipe", "pipe"] : "inherit",
  });
}
const app = ["exec", "-T", "-w", "/app/apps/server", "app", "node"];
try {
  // This file belongs to the isolated smoke project.
  // eslint-disable-next-line security/detect-non-literal-fs-filename
  writeFileSync(appEnv, "DATA_DIR=/data/boards\n");
  const production = ["-f", "deploy/docker-compose.prod.yml"];
  const site = {
    SITE_ADDRESS: "board.example.org",
    PUBLIC_ORIGIN: "https://board.example.org",
  };
  const prod = JSON.parse(
    compose([...production, "config", "--format", "json"], true, site),
  );
  assert.equal(prod.services.app.ports, undefined);
  assert.deepEqual(
    [
      ...new Set(prod.services.caddy.ports.map((p) => String(p.published))),
    ].sort(),
    ["443", "80"],
  );
  compose(["up", "-d", "--build", "--wait", "--wait-timeout", "120"]);
  const validateProxy = [
    ...production,
    "run",
    "--rm",
    "--no-deps",
    "caddy",
    "caddy",
    "validate",
    "--config",
    "/etc/caddy/Caddyfile",
  ];
  assert.throws(() => compose(validateProxy, true), /SITE_ADDRESS must/);
  assert.throws(
    () =>
      compose(validateProxy, true, {
        ...site,
        PUBLIC_ORIGIN: "http://board.example.org",
      }),
    /PUBLIC_ORIGIN must/,
  );
  compose(validateProxy, true, site);
  assert.throws(
    () =>
      compose(
        [
          "exec",
          "-T",
          "-e",
          "DATA_DIR=/tmp/tietie",
          "app",
          "node",
          "--input-type=module",
          "-e",
          'import { readConfig } from "./apps/server/dist/config.js"; readConfig(process.env);',
        ],
        true,
      ),
    /DATA_DIR must be inside/,
  );
  const address = "http://" + compose(["port", "caddy", "80"], true).trim();
  async function get(path, status = 200, options = {}) {
    const response = await fetch(address + path, {
      ...options,
      signal: AbortSignal.timeout(5000),
    });
    assert.equal(response.status, status, path);
    return response;
  }
  assert.deepEqual(await (await get("/healthz")).json(), { status: "ok" });
  assert.deepEqual(await (await get("/readyz")).json(), {
    status: "ready",
    activeRooms: 0,
  });
  assert.equal((await (await get("/api/config")).json()).schemaVersion, 1);
  const page = await get("/");
  assert.equal(page.headers.get("referrer-policy"), "no-referrer");
  assert.match(
    page.headers.get("content-security-policy"),
    /style-src-attr 'none'/,
  );
  assert.match(
    page.headers.get("content-security-policy"),
    /ws:\/\/localhost:8080/,
  );
  const html = await page.text();
  const asset = /src="(\/assets\/[^"]+\.js)"/.exec(html)?.[1];
  const style = /href="(\/assets\/[^"]+\.css)"/.exec(html)?.[1];
  assert.ok(asset);
  assert.ok(style);
  const modules = Array.from(
    html.matchAll(/rel="modulepreload"[^>]*href="(\/assets\/[^"]+\.js)"/g),
    (match) => match[1],
  );
  assert.ok(modules.some((path) => path.startsWith("/assets/vendor-")));
  assert.equal(page.headers.get("cache-control"), "no-store");
  for (const [path, mime] of [
    [asset, /javascript/],
    ...modules.map((path) => [path, /javascript/]),
    [style, /text\/css/],
  ]) {
    const original = await get(path, 200, {
      headers: { "Accept-Encoding": "identity" },
    });
    assert.equal(original.headers.get("content-encoding"), null);
    const cache = original.headers.get("cache-control");
    assert.match(cache ?? "", /\bmax-age=31536000\b/);
    assert.match(cache ?? "", /\bimmutable\b/);
    const bytes = Buffer.from(await original.arrayBuffer());
    for (const encoding of ["br", "gzip"]) {
      const variant = await get(path, 200, {
        headers: { "Accept-Encoding": encoding },
      });
      assert.equal(variant.headers.get("content-encoding"), encoding);
      assert.equal(variant.headers.get("cache-control"), cache);
      assert.match(variant.headers.get("content-type"), mime);
      assert.match(variant.headers.get("vary"), /accept-encoding/i);
      const length = Number(variant.headers.get("content-length"));
      assert.ok(length > 0 && length < bytes.length);
      // fetch decodes the negotiated representation before exposing the body.
      assert.ok(Buffer.from(await variant.arrayBuffer()).equals(bytes));
    }
  }
  await get(asset, 412, { headers: { "If-Match": '"older-build"' } });
  const range = await get(asset, 416, {
    headers: { Range: "bytes=999999999-" },
  });
  assert.match(range.headers.get("content-range"), /^bytes \*\/\d+$/);
  assert.deepEqual(await range.json(), { code: "REQUEST_ERROR" });
  const id = randomUUID().replaceAll("-", "");
  const invitation = await get("/r/" + id, 200, {
    headers: { "Sec-Fetch-Dest": "document" },
  });
  assert.equal(invitation.headers.get("cache-control"), "no-store");
  assert.ok(
    invitation.headers.get("link")?.includes("</api/rooms/" + id + ">"),
  );
  assert.equal(await invitation.text(), html);
  await get("/api/rooms/" + id + "?check=" + id, 404, {
    headers: { Referer: address + "/r/" + id },
  });

  compose([
    ...app,
    "-e",
    `const db = require("better-sqlite3")(process.env.DATA_DIR + "/tietie.db", { fileMustExist: true });
     db.exec("CREATE TABLE smoke(v INTEGER); INSERT INTO smoke VALUES(42)");
     db.close();`,
  ]);
  compose(["up", "-d", "--no-deps", "--force-recreate", "--wait", "app"]);
  // A backup from the recreated container must still contain the original record.
  compose([
    ...app,
    "-e",
    `const fs = require("node:fs");
    for (let day = 1; day <= 7; day++) fs.writeFileSync("/backups/tietie-2000010" + day + ".db", "");`,
  ]);
  const date = new Date().toISOString().slice(0, 10).replaceAll("-", "");
  if (process.platform === "win32") {
    compose([
      ...app,
      "/app/scripts/backup-sqlite.mjs",
      "/backups/tietie-" + date + ".db",
    ]);
  } else {
    execFileSync("sh", ["deploy/backup-sqlite.sh"], { env, stdio: "inherit" });
  }
  compose([
    ...app,
    "-e",
    `const assert = require("node:assert/strict");
     const db = require("better-sqlite3")(process.argv[1], { readonly:true, fileMustExist:true });
     assert.equal(db.pragma("integrity_check", {simple:true}), "ok");
     assert.equal(db.prepare("SELECT v FROM smoke").pluck().get(), 42);
     db.close();
     const files = require("node:fs").readdirSync("/backups").filter(name => name.endsWith(".db")).sort();
     assert.equal(files.length, 7);
     assert.equal(files[0], "tietie-20000102.db");`,
    "/backups/tietie-" + date + ".db",
  ]);
  compose(["stop", "app"]);
  await get("/ws/" + id + "?check=" + id, 502);
  const appLogs = compose(["logs", "--no-color", "app"], true);
  const access = compose(
    ["exec", "-T", "caddy", "cat", "/var/log/caddy/access.json"],
    true,
  );
  const runtime = compose(
    ["exec", "-T", "caddy", "cat", "/var/log/caddy/runtime.json"],
    true,
  );
  assert.match(appLogs, /"event":"shutdown"/);
  for (const log of [access, runtime]) {
    const records = log
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line))
      .filter((record) => record.request);
    assert.ok(records.some((record) => record.status === 502));
    assert.ok(records.every((record) => !Object.hasOwn(record.request, "uri")));
  }
  assert.ok(
    ![appLogs, access, runtime].some((log) => log.includes(id)),
    "room ID leaked to logs",
  );
  console.log(
    "Compose smoke passed (SPA, probes, proxy, backup, shutdown, 502 logs).",
  );
} finally {
  try {
    compose(["down", "--volumes", "--remove-orphans", "--rmi", "local"]);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}
