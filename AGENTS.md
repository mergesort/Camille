# Camille Project

This file contains durable guidance for agents working in this repository. See https://agents.md/.

## Project Intent

- Camille is the TypeScript/Cloudflare Workers successor to the original Swift/Redis bot. The rewrite prioritizes behavior parity, maintainability, low latency, and a contributor-friendly feature layout.
- Preserve reliable Slack event handling, KV-backed state, and fast responses while keeping feature modules straightforward to test and extend.
- The deployable application lives in `camille-bot/`; the repository root owns shared documentation, planning, and agent tooling.

## Repository Shape

- `camille-bot/`: Worker source, tests, local tooling, and Cloudflare configuration.
- `project_docs/`: product history and operational documentation. Update it when behavior or operator workflows change.
- `PLANS.md`: current milestones, decisions, validation evidence, risks, and follow-up work.
- `.agents/`: canonical shared commands, hooks, and skills managed by dotagents.
- Follow the nearest `AGENTS.md`; `camille-bot/AGENTS.md` adds Worker-specific rules.

## Agent Configuration

- `AGENTS.md` is the canonical instruction format. `CLAUDE.md` compatibility files are relative symlinks to the nearest `AGENTS.md`; edit the target, not the symlink.
- The links are committed. In an interactive terminal, select Project folder with `npm run agents` from the repository root to apply or repair dotagents project links.
- Treat `.agents/` as the source of truth for portable commands, hooks, and skills. Do not edit generated client directories such as `.claude/`, `.codex/`, `.cursor/`, or `.github/skills` directly.
- Current project links cover Claude, Codex, Cursor, GitHub Copilot skills, Factory, OpenCode, and Gemini. Amp was selected, but dotagents 0.1.3 produced no Amp-specific project link. Repository rule files remain explicit because dotagents project scope does not link them.

## Planning and Documentation

- Maintain `PLANS.md` using the process at https://developers.openai.com/cookbook/articles/codex_exec_plans.
- Update progress and validation evidence after material work. Put temporary decisions and open questions in `PLANS.md`; promote only durable rules here.
- Keep `README.md` focused on contributors and operators. Keep agent-only constraints in `AGENTS.md`.
- Treat `project_docs/dev_plan.md` and `project_docs/progress.md` as historical context, not proof of current behavior. Verify the current source, tests, configuration, and Git history before relying on an old claim.

## Product contracts and targets

Workspace rejection and immutable link records are planned for phase 3. Verify current behavior before assuming these protections exist.

- Preserve the lightweight custom Slack integration. Do not introduce Slack Bolt without a documented architectural decision; keep outbound Slack calls centralized in `src/shared/slack/messaging.ts`.
- Slack delivery semantics are product-critical: authenticate the untouched request body, acknowledge valid events promptly with `ExecutionContext.waitUntil`, retain safe retry metadata, and ignore bot-authored events to prevent loops.
- Camille is a single-workspace deployment. Accept signed Slack envelopes only when `team_id` matches the configured `SLACK_COMMUNITY_ID`.
- Do not restore whole-event KV deduplication casually. It was tried after a Slack retry incident and deliberately removed; link tracking owns narrower same-message idempotency because its writes need retry protection.
- Link shares and deletion markers use immutable, message-specific `link-entry:` KV records so concurrent Worker isolates cannot overwrite or resurrect one another. Keep legacy `link:` records readable until their TTLs expire; do not replace this with a URL-keyed read-then-write flow.
- Preserve established response placement: help is ephemeral; karma is top-level unless its source is threaded; greetings, inclusive-language responses, lost-hours confirmations, and link context remain threaded.
- Treat link parsing as a behavior contract. Changes must retain coverage for decimals and IP addresses, code blocks, Slack link forms, bare-domain mentions, duplicates, and retries.
- X/Twitter rewriting was intentionally removed in 2026. Do not reintroduce it incidentally.

## Safety and Validation

- Never commit Slack credentials, Cloudflare credentials, or `.dev.vars`. Keep non-secret production bindings in `.github/wrangler.toml` so CI deployments are reproducible.
- Preserve unrelated working-tree changes and avoid destructive Git operations.
- GitHub Actions is the exclusive production writer. Do not deploy or roll back directly with Wrangler or the Cloudflare dashboard; dispatch `.github/workflows/deploy.yml` so every production mutation shares its concurrency lock.
- A deployment or rollback requires explicit authorization. Record the active version and live verification in `PLANS.md` or the CI job summary.

## Root Commands

- Install agent tooling: `npm ci`
- Configure or repair agent links: `npm run agents`
- Install Worker dependencies: `npm --prefix camille-bot install --ignore-scripts --no-save wrangler@4.168.0 @cloudflare/workers-types@5.20261123.1`
- Test Worker: `npm --prefix camille-bot test -- --runInBand`
- Build Worker: `npm --prefix camille-bot run build`
- Follow the shared `camille-check` skill. Before handing off substantial work, run Code Review, Test Audit and Deslop. If a global skill is unavailable, perform its checks manually and report the gap.
- Develop locally: `npm --prefix camille-bot run dev-local`
