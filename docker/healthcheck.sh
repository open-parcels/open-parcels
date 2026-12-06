#!/usr/bin/env bash
# Docker health check: asks the server whether it is ready, with bash alone. A `node -e` probe
# costs about 40 MB inside the container's memory limit every 30 seconds.
# Probes the address the server listens on; a wildcard (the default) is reached on loopback.
set -euo pipefail
host=${OPENPARCELS_HOST:-}
case "$host" in
  "" | 0.0.0.0 | ::) host=127.0.0.1 ;;
esac
exec 3<>"/dev/tcp/$host/${OPENPARCELS_PORT:-3000}"
printf 'GET /api/v1/health/ready HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n' >&3
IFS= read -r -t 4 status <&3
[[ "$status" =~ ^HTTP/1\.[01]\ 200\  ]]
