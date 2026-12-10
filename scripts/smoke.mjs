import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID, randomInt } from "node:crypto";

const project = "tietie-smoke-" + randomUUID().slice(0, 8);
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
  APP_ENV_FILE: "../.env.example",
  PORT: "3000",
  SITE_ADDRESS: ":80",
  PUBLIC_ORIGIN: "http://localhost:8080",
};
function compose(args, capture = false) {
  return execFileSync("docker", [...base, ...args], {
    env,
    encoding: "utf8",
    stdio: capture ? ["ignore", "pipe", "pipe"] : "inherit",
  });
}
const app = ["exec", "-T", "-w", "/app/apps/server", "app", "node"];
try {
  const prod = JSON.parse(
    compose(
      ["-f", "deploy/docker-compose.prod.yml", "config", "--format", "json"],
      true,
    ),
  );
  assert.equal(prod.services.app.ports, undefined);
  assert.deepEqual(
    [
      ...new Set(prod.services.caddy.ports.map((p) => String(p.published))),
    ].sort(),
    ["443", "80"],
  );
  compose(["up", "-d", "--build", "--wait", "--wait-timeout", "120"]);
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
  assert.ok(asset);
  assert.match((await get(asset)).headers.get("content-type"), /javascript/);
  const id = randomUUID().replaceAll("-", "");
  assert.equal(await (await get("/r/" + id)).text(), html);
  await get("/api/rooms/" + id, 404, {
    headers: { Referer: address + "/r/" + id },
  });

  compose([
    ...app,
    "-e",
    `const db = require("better-sqlite3")("/data/tietie.db");
     db.exec("CREATE TABLE smoke(v INTEGER); INSERT INTO smoke VALUES(42)");
     db.close();`,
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
     db.close();`,
    "/backups/tietie-" + date + ".db",
  ]);
  compose(["stop", "app"]);
  await get("/ws/" + id, 502);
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
  assert.match(access, /\/r\/\[REDACTED\]/);
  assert.match(runtime, /502/);
  assert.ok(
    ![appLogs, access, runtime].some((log) => log.includes(id)),
    "room ID leaked to logs",
  );
  console.log(
    "Compose smoke passed (SPA, probes, proxy, backup, shutdown, 502 logs).",
  );
} finally {
  compose(["down", "--volumes", "--remove-orphans", "--rmi", "local"]);
}
