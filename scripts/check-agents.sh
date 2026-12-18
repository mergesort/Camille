#!/usr/bin/env bash
set -eu
test CLAUDE.md -ef AGENTS.md
test camille-bot/CLAUDE.md -ef camille-bot/AGENTS.md
for client in .claude .codex; do
  test "$client/skills/camille-check/SKILL.md" -ef .agents/skills/camille-check/SKILL.md
done
