#!/bin/sh
set -eu

site=$(printf '%s' "$SITE_ADDRESS" | tr '[:upper:]' '[:lower:]')
origin=$(printf '%s' "${PUBLIC_ORIGIN%/}" | tr '[:upper:]' '[:lower:]')
case "$site" in
  *[!a-z0-9.-]*|*.localhost) echo 'SITE_ADDRESS must be a production hostname' >&2; exit 1 ;;
esac
if ! printf '%s\n' "$site" | grep -Eq '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])?$'; then
  echo 'SITE_ADDRESS must be a DNS name for the production site' >&2
  exit 1
fi
case "$origin" in
  "https://$site"|"https://$site:443") exec "$@" ;;
  *) echo 'PUBLIC_ORIGIN must be the HTTPS origin of SITE_ADDRESS' >&2; exit 1 ;;
esac
