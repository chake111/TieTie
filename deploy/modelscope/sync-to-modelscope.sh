#!/bin/sh
set -eu

if [ "$#" -ne 2 ] || [ -z "$2" ]; then
  printf 'Usage: %s <commit-or-tag> <new-output-directory>\n' "$0" >&2
  exit 2
fi

repo=$(git -C "$(dirname "$0")" rev-parse --show-toplevel)
sha=$(git -C "$repo" rev-parse --verify --end-of-options "$1^{commit}")
parent=$(cd "$(dirname -- "$2")" && pwd -P)
output="$parent/$(basename -- "$2")"
lock="$output.export-lock"
mkdir "$lock"
archive="$lock/source.tar"
payload="$lock/space"
cleanup() {
  rm -f "$archive"
  if [ -d "$payload" ] && ! rmdir "$payload" 2>/dev/null; then
    printf "Export interrupted. Inspect %s before retrying.\n" "$lock" >&2
    return
  fi
  rmdir "$lock"
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM

if [ -e "$output" ] || [ -L "$output" ]; then
  printf 'Export directory already exists: %s\n' "$output" >&2
  exit 2
fi

git -C "$repo" archive --format=tar --output="$archive" "$sha" \
  .dockerignore package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json \
  apps/server/package.json apps/server/tsconfig.json apps/server/tsconfig.build.json \
  apps/server/src apps/server/scripts \
  apps/web/package.json apps/web/tsconfig.json apps/web/vite.config.ts apps/web/index.html apps/web/src \
  packages/shared/package.json packages/shared/tsconfig.json packages/shared/tsconfig.build.json packages/shared/src \
  deploy/modelscope/Dockerfile deploy/modelscope/README.md deploy/modelscope/LICENSE \
  ':(exclude,glob)**/.env*' ':(exclude,glob)**/.local/**' \
  ':(exclude,glob)**/node_modules/**' ':(exclude,glob)**/dist/**' \
  ':(exclude,glob)**/coverage/**' ':(exclude,glob)**/backups/**' \
  ':(exclude,glob)**/data/**' ':(exclude,glob)**/*.db*' ':(exclude,glob)**/*.sqlite*' \
  ':(exclude,glob)**/*.bak' ':(exclude,glob)**/*.pem' ':(exclude,glob)**/*.key' \
  ':(exclude,glob)**/*.p12' ':(exclude,glob)**/*.pfx' \
  ':(exclude,glob)**/.npmrc' ':(exclude,glob)**/.netrc' \
  ':(exclude,glob)**/credentials' ':(exclude,glob)**/credentials.*'

mkdir "$payload"
tar -xf "$archive" -C "$payload"
mv "$payload/deploy/modelscope/Dockerfile" "$payload/Dockerfile"
mv "$payload/deploy/modelscope/README.md" "$payload/README.md"
mv "$payload/deploy/modelscope/LICENSE" "$payload/LICENSE"
rmdir "$payload/deploy/modelscope" "$payload/deploy"
printf '%s\n' "$sha" > "$payload/SOURCE_SHA"
mv "$payload" "$output"
printf 'Exported %s to %s\n' "$sha" "$output"
