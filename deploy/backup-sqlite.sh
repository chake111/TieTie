#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
docker compose --env-file "${TIETIE_ENV_FILE:-.env.example}" -f deploy/docker-compose.yml exec -T app \
  node /app/scripts/backup-sqlite.mjs "/backups/tietie-$(date -u +%Y%m%d).db"
