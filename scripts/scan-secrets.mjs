import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

const image =
  "ghcr.io/gitleaks/gitleaks:v8.30.0@sha256:691af3c7c5a48b16f187ce3446d5f194838f91238f27270ed36eef6359a574d9";
const args = [
  "run",
  "--rm",
  "--network",
  "none",
  "-v",
  resolve(".") + ":/repo:ro",
  "-w",
  "/repo",
  "-e",
  "GIT_CONFIG_COUNT=1",
  "-e",
  "GIT_CONFIG_KEY_0=safe.directory",
  "-e",
  "GIT_CONFIG_VALUE_0=/repo",
  image,
];
for (const scan of [
  ["git", "--log-opts=--all"],
  ["dir", "."],
]) {
  const result = spawnSync(
    "docker",
    [...args, ...scan, "--redact", "--no-banner"],
    { stdio: "inherit" },
  );
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
