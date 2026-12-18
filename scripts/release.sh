#!/usr/bin/env bash
# Run from camille-bot in the serialized GitHub Actions dispatch.
set -euo pipefail
[[ $GITHUB_EVENT_NAME == workflow_dispatch && $GITHUB_REF == refs/heads/main && $GITHUB_REPOSITORY == mergesort/Camille ]] || exit 1
: "${CLOUDFLARE_ACCOUNT_ID:?}" "${CLOUDFLARE_API_TOKEN:?}"
uuid='^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
host=camille-bot.mergesort.workers.dev

wrangler() {
  pnpm exec wrangler "$@" --config wrangler.jsonc
}

active_deployment() {
  wrangler deployments list --json | jq -er '
    max_by(.created_on) | select(.versions | length == 1)
    | select(.versions[0].percentage == 100) | [.id, .versions[0].version_id] | @tsv'
}

smoke_test() {
  local origin=$1 response status
  local -a options=(--silent --show-error --retry 3 --retry-all-errors --max-time 15)
  response=$(curl "${options[@]}" --fail "$origin/") || exit 1
  [[ $response == 'Camille Bot is running!' ]] || exit 1
  # Exercise timestamp rejection without sending a real event or a secret.
  status=$(curl "${options[@]}" -o /dev/null -w '%{http_code}' -H 'content-type: application/json' \
    -H 'x-slack-request-timestamp: 1' -H 'x-slack-signature: v0=expired' \
    --data '{}' "$origin/slack/events") || exit 1
  [[ $status == 401 ]] || exit 1
}

check_main() {
  local head
  head=$(git ls-remote --exit-code origin refs/heads/main)
  [[ ${head%%[[:space:]]*} == "$GITHUB_SHA" ]] || { echo 'main advanced, refusing release' >&2; exit 1; }
}

bash "$(dirname "$0")/check-account.sh"
wrangler whoami --account "$CLOUDFLARE_ACCOUNT_ID" --json |
  jq -e --arg id "$CLOUDFLARE_ACCOUNT_ID" '.loggedIn and any(.accounts[]; .id == $id)' >/dev/null
before=$(active_deployment)
read -r deployment previous <<<"$before"
[[ $deployment =~ $uuid && $previous =~ $uuid ]] || exit 1

case "$OPERATION" in
  deploy)
    check_main
    output=$(mktemp)
    WRANGLER_OUTPUT_FILE_PATH="$output" wrangler versions upload --strict --keep-vars --message "Candidate $GITHUB_SHA"
    TARGET_VERSION=$(jq -er 'select(.type == "version-upload" and .worker_name == "camille-bot") | .version_id' "$output")
    ;;
  rollback)
    [[ $deployment == "$EXPECTED_DEPLOYMENT" ]] || { echo 'Unexpected active deployment' >&2; exit 1; }
    ;;
  *) exit 1 ;;
esac

[[ $TARGET_VERSION =~ $uuid ]] || exit 1
wrangler versions view "$TARGET_VERSION" --json |
  jq -e --arg id "$TARGET_VERSION" '.id == $id and .metadata.has_preview == true' >/dev/null
smoke_test "https://${TARGET_VERSION:0:8}-$host"
check_main
[[ $(active_deployment) == "$before" ]] || { echo 'Deployment changed during verification' >&2; exit 1; }
echo "Replacing deployment $deployment (version $previous) with $TARGET_VERSION" >> "$GITHUB_STEP_SUMMARY"
if [[ $OPERATION == deploy ]]; then
  wrangler versions deploy "$TARGET_VERSION@100%" --yes --message "Deploy $GITHUB_SHA"
else
  wrangler rollback "$TARGET_VERSION" --yes --message "Authorized rollback $GITHUB_RUN_ID"
fi

for attempt in {1..5}; do
  current=$(active_deployment)
  read -r active version <<<"$current"
  if [[ $version == "$TARGET_VERSION" ]]; then
    echo "Active deployment $active (version $version)" >> "$GITHUB_STEP_SUMMARY"
    smoke_test "https://$host"
    echo 'Health and stale Slack signature checks passed.' >> "$GITHUB_STEP_SUMMARY"
    exit 0
  fi
  sleep 2
done
echo 'Could not verify the active version' >&2
exit 1
