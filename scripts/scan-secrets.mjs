import { execFileSync } from "node:child_process";
import { posix, relative, sep } from "node:path";

const image =
  "ghcr.io/gitleaks/gitleaks:v8.30.0@sha256:691af3c7c5a48b16f187ce3446d5f194838f91238f27270ed36eef6359a574d9";
const [root, gitDir, commonDir] = execFileSync(
  "git",
  [
    "rev-parse",
    "--path-format=absolute",
    "--show-toplevel",
    "--git-dir",
    "--git-common-dir",
  ],
  { encoding: "utf8" },
)
  .trimEnd()
  .split(/\r?\n/);
const containerGitDir = posix.join(
  "/git-common",
  relative(commonDir, gitDir).split(sep).join("/"),
);

execFileSync(
  "docker",
  [
    "run",
    "--rm",
    "--network",
    "none",
    "-v",
    root + ":/repo:ro",
    "-v",
    commonDir + ":/git-common:ro",
    "-w",
    "/repo",
    "-e",
    "GIT_DIR=" + containerGitDir,
    "-e",
    "GIT_WORK_TREE=/repo",
    "-e",
    "GIT_CONFIG_COUNT=1",
    "-e",
    "GIT_CONFIG_KEY_0=safe.directory",
    "-e",
    "GIT_CONFIG_VALUE_0=/repo",
    "--entrypoint",
    "sh",
    image,
    "-ec",
    "git rev-parse --verify 'HEAD^{commit}' >/dev/null\ngitleaks git --log-opts=--all --redact --no-banner\nexec gitleaks dir . --redact --no-banner",
  ],
  { stdio: "inherit" },
);
