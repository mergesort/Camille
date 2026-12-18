#!/usr/bin/env bash
# Check the repository rules even when a contributor has global Git exclusions.
set -eu
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cp .gitignore "$tmp/"
git init -q "$tmp"
cd "$tmp"
for file in .dev.vars .dev.vars.local camille-bot/.dev.vars camille-bot/.dev.vars.production; do
  git -c core.excludesFile=/dev/null check-ignore -q "$file" || {
    echo "Git could stage $file" >&2
    exit 1
  }
done
if git -c core.excludesFile=/dev/null check-ignore -q camille-bot/.dev.vars.example; then
  echo 'The Worker template must remain visible to Git' >&2
  exit 1
fi
