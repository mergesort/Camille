#!/usr/bin/env bash
set -euo pipefail
# Pin the intended account independently of the credentials configured in Actions.
expected=96b1ea5d7db346c5d1a69217a3be57e8e3fce7f99ed2331db095224133463422
actual=$(printf %s "${CLOUDFLARE_ACCOUNT_ID:?}" | shasum -a 256)
if [[ ${actual%% *} != "$expected" ]]; then
  echo 'Cloudflare account does not match Camille production' >&2
  exit 1
fi
