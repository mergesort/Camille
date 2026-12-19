# Camille Bot

These instructions extend the repository-root `AGENTS.md` for the deployable Worker.

## Architecture

- `src/index.ts` is the Cloudflare Worker composition root and HTTP router.
- Keep each user-facing capability in its existing feature directory. Keep cross-cutting configuration, logging, Slack, regex, link, and storage code under `src/shared/`.
- Pass configuration, logging, and storage dependencies into feature handlers. Do not read `process.env` in Worker application code; use the typed `Env` and `Config` boundary.
- Keep KV keys and serialization owned by the feature storage module. Remember that Workers KV is eventually consistent.
- Preserve Slack request-signature verification against the original request body before trusting or parsing an event.
- Keep feature implementation, storage, exports, and tests together in the feature directory. Shared infrastructure belongs under `src/shared/`, not inside a feature.
- Keep storage key prefixes as named constants in the owning storage module; changing a prefix is a data migration.

## Security and Configuration

- Treat Slack tokens and signing secrets as Wrangler secrets. Never place them in source, tracked configuration, fixtures, logs, or command arguments.
- `camille-bot/wrangler.jsonc` is the tracked production deployment contract and must contain only non-secret bindings and variables. `.dev.vars`, `wrangler.toml`, and `wrangler.dev.toml` are ignored local overrides.
- `.dev.vars.example` contains placeholders only; keep it synchronized with runtime configuration without adding real values.
- Do not log tokens, signatures, cookies, full request bodies, arbitrary message text, or full URLs that may contain user data or credentials.
- Keep user-visible failures generic. Put stable diagnostic fields such as feature, result, reason, status, duration, and safe IDs in structured logs.

## Code and Tests

- TypeScript strict mode is enabled. Use `unknown` plus narrowing instead of introducing new `any` values.
- Put suites, fixtures and helpers in the owning module’s `tests/` folder. Use `*.test.ts` only for runnable suites. Keep imports from `tests/` out of Worker code.
- Mock Slack and KV boundaries. Add meaningful regression coverage for changed parsing, storage, routing, or Slack behavior.
- Prefer realistic Slack-formatted fixtures, including mentions, `thread_ts`, retries, `link_shared` events, and Slack's angle-bracket link syntax where relevant.
- Centralize shared regular expressions in `src/shared/regex/patterns.ts` and explain non-obvious patterns.
- Use the shared logger and preserve error context without exposing sensitive payloads.
- Update `/help`, contributor documentation, and operator configuration whenever a user-facing capability or required Slack scope changes.

## Adding a feature

Keep parsing and decisions independent of Slack and KV calls. Register message features in `src/shared/slack/message.ts` and new event types in `src/shared/slack/dispatch.ts`. Test response placement and failure behavior. Give each configurable feature a single switch covering help and external work. Document the default and any required bindings.

Use the root verification commands and record validation in `PLANS.md`.
