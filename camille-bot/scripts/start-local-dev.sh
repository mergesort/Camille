#!/usr/bin/env bash

set -euo pipefail

if ! command -v ngrok >/dev/null 2>&1; then
  echo "Install the native ngrok CLI from https://ngrok.com/download before running this command."
  exit 1
fi

ngrok http 8787 >/dev/null &
ngrok_pid=$!
trap 'kill "$ngrok_pid" 2>/dev/null || true' EXIT INT TERM

ngrok_url=""
for _ in {1..20}; do
  ngrok_url=$(curl --fail --silent http://localhost:4040/api/tunnels \
    | sed -n 's/.*"public_url":"\(https:[^"]*\)".*/\1/p' \
    | head -n 1) || true
  if [[ -n "$ngrok_url" ]]; then
    break
  fi
  sleep 0.25
done

if [[ -z "$ngrok_url" ]]; then
  echo "ngrok did not expose a tunnel within five seconds."
  exit 1
fi

echo "Slack event URL: ${ngrok_url}/slack/events"
pnpm dev
