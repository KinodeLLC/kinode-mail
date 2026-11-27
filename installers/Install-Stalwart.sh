#!/bin/sh
set -eu

usage() { echo "Usage: sh Install-Stalwart.sh [--dry-run]" >&2; exit 2; }
if [ "$#" -gt 1 ]; then usage; fi
case "${1:-}" in
  --dry-run) set -- cat ;;
  "")
    if docker container inspect kinode-mail-stalwart >/dev/null 2>&1; then
      echo 'The mail container already exists. Manage it with Docker.' >&2
      exit 1
    fi
    for volume in kinode-mail-stalwart_config kinode-mail-stalwart_messages; do
      if docker volume inspect "$volume" >/dev/null 2>&1; then
        echo "The volume $volume already exists. Use the existing deployment or restore it manually." >&2
        exit 1
      fi
    done
    set -- docker compose --project-name kinode-mail-stalwart -f - up --detach ;;
  *) usage ;;
esac
"$@" <<'STALWART_COMPOSE'
name: kinode-mail-stalwart
services:
  mail:
    image: docker.io/stalwartlabs/stalwart@sha256:ed3153af935f0125ed0424b2a6d7d5891915a9249189dda76860a27f906b64ea
    container_name: kinode-mail-stalwart
    init: true
    restart: unless-stopped
    ports:
      - "25:25"
      - "127.0.0.1:8443:443"
      - "465:465"
      - "993:993"
      - "127.0.0.1:8081:8080"
    volumes:
      - config:/etc/stalwart
      - messages:/var/lib/stalwart
volumes:
  config: {}
  messages: {}
STALWART_COMPOSE
case "$1" in
  docker) printf '%s\n' 'Open http://127.0.0.1:8081/admin on the Docker host. Run docker logs kinode-mail-stalwart locally for the temporary administrator password.' ;;
esac
