#!/usr/bin/env bash
# Sets up (or updates) the public board on this server. Usage: sudo ./setup.sh board.example.com
set -euo pipefail
cd "$(dirname "$0")"

site="${1:-}"
if [[ ! "$site" =~ ^([a-z0-9-]+\.)+[a-z]{2,}$ ]]; then
  echo "Usage: sudo ./setup.sh board.example.com" >&2
  exit 1
fi

umask 077
echo "SITE=$site" > .env
if [[ ! -f public.config.json ]]; then
  invite="$(openssl rand -hex 6)"
  # Starts small: invited people only, gitlab.com only. The container user must be able to read it.
  sed -e 's/"host": "::1"/"host": "0.0.0.0"/' \
      -e 's/"proxy": false/"proxy": true/' \
      -e 's/"customGitlab": true/"customGitlab": false/' \
      -e 's/"maxVisitors": 200/"maxVisitors": 50/' \
      -e 's/"maxWorlds": 50/"maxWorlds": 10/' \
      -e "s/\"mode\": \"public\",/\"mode\": \"public\",\n  \"inviteCode\": \"$invite\",\n  \"worldMemoryMb\": 80,/" \
      -e "s/\"allowedHosts\": \[\]/\"allowedHosts\": [\"$site\"]/" \
      ../public.config.example.json > public.config.json
  chmod 644 public.config.json
  echo "Invite code: $invite"
fi

docker compose up -d --build
docker compose restart board
echo "Running at https://$site (the first certificate can take a minute)."
