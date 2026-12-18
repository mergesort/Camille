#!/usr/bin/env bash
# Exercise the real release script with local doubles for every external command.
set -eu
export GITHUB_EVENT_NAME=workflow_dispatch GITHUB_REF=refs/heads/main GITHUB_REPOSITORY=mergesort/Camille
export GITHUB_SHA=approved GITHUB_RUN_ID=1 CLOUDFLARE_ACCOUNT_ID=test CLOUDFLARE_API_TOKEN=test
export EXPECTED_DEPLOYMENT=aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa
export TARGET_VERSION=bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb
export previous_id=cccccccc-cccc-cccc-cccc-cccccccccccc
tmp=$(mktemp -d)
export GITHUB_STEP_SUMMARY="$tmp/summary" changes="$tmp/changes"
trap 'rm -rf "$tmp"' EXIT

git() { printf '%s\trefs/heads/main\n' "${head_sha:-approved}"; }
curl() {
  case "${!#}" in
    */slack/events)
      echo "${slack_status:-401}"
      if [[ $scenario == interrupted ]]; then return 18; fi
      ;;
    *) echo 'Camille Bot is running!' ;;
  esac
}
pnpm() {
  local id=aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa version=$previous_id
  case "$3 $4" in
    'whoami '*)
      touch "$changes.whoami"
      echo '{"loggedIn":true,"accounts":[{"id":"test"},{"id":"other"}]}' ;;
    'deployments list')
      if [[ -s $changes ]]; then version=$TARGET_VERSION; id=dddddddd-dddd-dddd-dddd-dddddddddddd; fi
      if [[ -f $changes.preview && $scenario == race ]]; then id=$previous_id; fi
      echo "[{\"id\":\"$id\",\"versions\":[{\"version_id\":\"$version\",\"percentage\":100}]}]" ;;
    'versions upload') echo "{\"type\":\"version-upload\",\"worker_name\":\"camille-bot\",\"version_id\":\"$TARGET_VERSION\"}" > "$WRANGLER_OUTPUT_FILE_PATH" ;;
    'versions view')
      touch "$changes.preview"
      echo "{\"id\":\"$TARGET_VERSION\",\"metadata\":{\"has_preview\":true}}" ;;
    'versions deploy') echo "deploy $5" >> "$changes" ;;
    'rollback '*) echo "rollback $4" >> "$changes" ;;
    *) return 1 ;;
  esac
}
# The test token can access both accounts, but only "test" has the production fingerprint.
shasum() {
  case "$(cat)" in
    test) echo '96b1ea5d7db346c5d1a69217a3be57e8e3fce7f99ed2331db095224133463422  -' ;;
    *) echo 'different  -' ;;
  esac
}
export -f git curl pnpm shasum
export scenario=normal
export TMPDIR=$tmp
for operation in deploy rollback; do
  OPERATION=$operation bash scripts/release.sh
  expected=$TARGET_VERSION
  if [[ $operation == deploy ]]; then expected=$expected@100%; fi
  [[ $(cat "$changes") == "$operation $expected" ]] || exit 1
  : > "$changes"
  rm "$changes.preview"
done

expect_refusal() {
  rm -f "$changes.preview"
  if env "$@" bash scripts/release.sh; then echo 'Unexpected release success' >&2; exit 1; fi
  [[ ! -s $changes ]] || exit 1
}
expect_refusal OPERATION=deploy GITHUB_EVENT_NAME=push
expect_refusal OPERATION=deploy head_sha=newer
expect_refusal OPERATION=deploy slack_status=200
expect_refusal OPERATION=rollback scenario=race
expect_refusal OPERATION=rollback EXPECTED_DEPLOYMENT=wrong
expect_refusal OPERATION=rollback TARGET_VERSION=malformed
expect_refusal OPERATION=deploy scenario=interrupted
for operation in deploy rollback; do
  rm -f "$changes.whoami"
  expect_refusal OPERATION="$operation" CLOUDFLARE_ACCOUNT_ID=other
  [[ ! -e $changes.whoami ]] || exit 1
done
