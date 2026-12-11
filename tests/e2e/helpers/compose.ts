import { execFile } from "node:child_process";
import { randomInt, randomUUID } from "node:crypto";
import { mkdtemp, rm, rmdir, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execute = promisify(execFile);
const workspace = fileURLToPath(new URL("../../../", import.meta.url));

function localPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const listener = createServer().once("error", reject);
    listener.listen(0, "127.0.0.1", () => {
      const address = listener.address();
      listener.close(() => {
        if (address && typeof address === "object") resolve(address.port);
        else reject(new Error("No port allocated for Compose"));
      });
    });
  });
}

export interface ComposeStack {
  origin: string;
  restart(): Promise<void>;
  terminate(): Promise<{ elapsedMs: number; exitCode: number }>;
  kill(): Promise<{ confirmedAtMs: number; exitCode: number }>;
  start(): Promise<void>;
  storageCounts(): Promise<{ rooms: number; objects: number; updates: number }>;
  ageRoomsAfterStop(ageMs: number): Promise<void>;
  readLogs(): Promise<{ app: string; access: string; runtime: string }>;
  runPeer(script: string, args: string[]): Promise<string>;
}

export async function withCompose(
  use: (stack: ComposeStack) => Promise<void>,
  {
    idleTtlDays,
    idleTtlSeconds,
    sweepIntervalMs,
    emptyRoomTtlHours,
    roomMemoryIdleMs,
    getRoomRatePerMinute,
    profileScript,
    appCpus,
    browserSuite = false,
  }: {
    idleTtlDays?: number;
    idleTtlSeconds?: number;
    sweepIntervalMs?: number;
    emptyRoomTtlHours?: number;
    roomMemoryIdleMs?: number;
    getRoomRatePerMinute?: number;
    profileScript?: string;
    appCpus?: number;
    browserSuite?: boolean;
  } = {},
): Promise<void> {
  const project = "tietie-e2e-" + randomUUID().slice(0, 8);
  const port = await localPort();
  const origin = "http://127.0.0.1:" + port;
  const subnet = `10.252.${randomInt(1, 255)}.0/24`;
  const folder = await mkdtemp(join(tmpdir(), project));
  const appEnv = join(folder, "app.env");
  const overlay = join(folder, "profile.yml");
  const needsOverlay = profileScript !== undefined || appCpus !== undefined;
  const prefix = [
    "compose",
    "--env-file",
    ".env.example",
    "-p",
    project,
    "-f",
    "deploy/docker-compose.yml",
  ];
  if (needsOverlay) prefix.push("-f", overlay);
  const env = {
    ...process.env,
    LOCAL_PORT: String(port),
    INTERNAL_SUBNET: subnet,
    APP_ENV_FILE: appEnv,
    PORT: "3000",
    SITE_ADDRESS: ":80",
    PUBLIC_ORIGIN: origin,
  };
  async function docker(args: string[], timeout = 30_000): Promise<string> {
    const { stdout } = await execute("docker", args, {
      cwd: workspace,
      env,
      timeout,
    });
    return stdout.trim();
  }
  const compose = (args: string[], timeout?: number) =>
    docker([...prefix, ...args], timeout);
  const readCounts = `
    SELECT
      count(*) AS rooms,
      coalesce(sum(object_count), 0) AS objects,
      (SELECT count(*) FROM room_updates) AS updates
    FROM rooms
  `;
  function databaseScript(body: string, readonly: boolean) {
    return `
      const requireFromServer = require("node:module").createRequire("/app/apps/server/package.json");
      const Database = requireFromServer("better-sqlite3");
      const db = new Database("/data/boards/tietie.db", { readonly: ${readonly} });
      try { ${body} } finally { db.close(); }
    `;
  }
  async function appState() {
    const id = await compose(["ps", "-a", "-q", "app"]);
    const state: { ExitCode: number } = JSON.parse(
      await docker(["inspect", "--format", "{{json .State}}", id]),
    );
    return state.ExitCode;
  }
  async function start(): Promise<void> {
    await compose(
      ["up", "-d", "--no-deps", "--wait", "--wait-timeout", "25", "app"],
      30_000,
    );
  }

  try {
    const settings = [
      ["ROOM_IDLE_TTL_DAYS", idleTtlDays],
      ["ROOM_IDLE_TTL_SECONDS", idleTtlSeconds],
      ["SWEEPER_INTERVAL_MS", sweepIntervalMs],
      ["EMPTY_ROOM_TTL_HOURS", emptyRoomTtlHours],
      ["ROOM_MEMORY_IDLE_MS", roomMemoryIdleMs],
      ["GET_ROOM_RATE_PER_MIN", getRoomRatePerMinute],
      ["NODE_ENV", idleTtlSeconds === undefined ? undefined : "test"],
    ]
      .filter(([, value]) => value !== undefined)
      .map(([key, value]) => `${key}=${value}\n`)
      .join("");
    // The browser worker runs many independent rooms through one local proxy address.
    const traffic = browserSuite
      ? "CREATE_ROOM_RATE_PER_MIN=60\nWS_HANDSHAKE_RATE_PER_MIN=240\n"
      : "";
    // Override only the environment file of this disposable project.
    // eslint-disable-next-line security/detect-non-literal-fs-filename
    await writeFile(
      appEnv,
      `DATA_DIR=/data/boards\nTRUSTED_PROXY_CIDRS=${subnet}\n` +
        settings +
        traffic,
    );
    if (needsOverlay) {
      const command = profileScript
        ? [
            "node",
            "--input-type=module",
            "-e",
            profileScript.replaceAll("$", () => "$$"),
          ]
        : undefined;
      // eslint-disable-next-line security/detect-non-literal-fs-filename
      await writeFile(
        overlay,
        JSON.stringify({ services: { app: { command, cpus: appCpus } } }),
      );
    }
    await compose(
      ["up", "-d", "--build", "--wait", "--wait-timeout", "90"],
      130_000,
    );
    if (appCpus !== undefined) {
      const id = await compose(["ps", "-q", "app"]);
      const nanoCpus = await docker([
        "inspect",
        "--format",
        "{{.HostConfig.NanoCpus}}",
        id,
      ]);
      if (Number(nanoCpus) !== appCpus * 1_000_000_000)
        throw new Error("Benchmark CPU limit was not applied");
    }
    await use({
      origin,
      async restart() {
        await compose(["restart", "-t", "15", "app"]);
      },
      async terminate() {
        const began = Date.now();
        await compose(["stop", "-t", "15", "app"]);
        const elapsedMs = Date.now() - began;
        return { elapsedMs, exitCode: await appState() };
      },
      async kill() {
        await compose(["kill", "-s", "SIGKILL", "app"]);
        // The command returns after the kill, giving an upper bound on the
        // stop time measured on the same clock as Chromium's ACK events.
        const confirmedAtMs = Date.now();
        return { confirmedAtMs, exitCode: await appState() };
      },
      start,
      async readLogs() {
        const [app, access, runtime] = await Promise.all([
          compose(["logs", "--no-color", "--no-log-prefix", "app"]),
          compose(["exec", "-T", "caddy", "cat", "/var/log/caddy/access.json"]),
          compose([
            "exec",
            "-T",
            "caddy",
            "cat",
            "/var/log/caddy/runtime.json",
          ]),
        ]);
        return { app, access, runtime };
      },
      runPeer(script, args) {
        return compose(
          [
            "run",
            "--rm",
            "--no-deps",
            "-T",
            "app",
            "node",
            "--input-type=module",
            "-e",
            script,
            "/app/apps/server/package.json",
            "ws://caddy",
            origin,
            ...args,
          ],
          65_000,
        );
      },
      async storageCounts() {
        const counts = await compose([
          "exec",
          "-T",
          "app",
          "node",
          "-e",
          databaseScript(
            `console.log(JSON.stringify(db.prepare(${JSON.stringify(readCounts)}).get()));`,
            true,
          ),
        ]);
        return JSON.parse(counts);
      },
      async ageRoomsAfterStop(ageMs) {
        if ((await appState()) !== 137)
          throw new Error(
            "Expected the disposable app to have exited from SIGKILL",
          );
        await compose([
          "run",
          "--rm",
          "--no-deps",
          "-T",
          "app",
          "node",
          "-e",
          databaseScript(
            `
            const age = Number(process.argv[1]);
            if (!Number.isSafeInteger(age) || age <= 0) throw new Error("Invalid fixture age");
            if (db.prepare("SELECT count(*) FROM room_updates").pluck().get() === 0)
              throw new Error("Expected persisted increments without snapshot compaction");
            db.prepare("UPDATE rooms SET last_active_at = ?").run(Date.now() - age);
          `,
            false,
          ),
          String(ageMs),
        ]);
      },
    });
  } finally {
    try {
      await compose(["down", "-v", "--rmi", "local", "--remove-orphans"]);
    } finally {
      // The target is the absolute folder created above by mkdtemp.
      await rm(appEnv, { force: true });
      if (needsOverlay) await rm(overlay, { force: true });
      // eslint-disable-next-line security/detect-non-literal-fs-filename
      await rmdir(folder);
    }
  }
}
