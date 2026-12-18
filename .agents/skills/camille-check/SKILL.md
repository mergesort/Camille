---
name: camille-check
description: Verify a Camille change locally before review, including Slack delivery, feature switches and Worker configuration.
---

Read both AGENTS.md files and inspect staged, unstaged and new files. From the repository root, run the affected feature tests first with `npm --prefix camille-bot test -- --runInBand --testPathPattern=<feature>`.

For Slack changes, use signed fixtures and mocked outbound calls. Check response placement, retries and the absence of effects when disabled.

Run the following from the root after installing dependencies as described in AGENTS.md.

```sh
npm --prefix camille-bot run build
npm --prefix camille-bot test -- --runInBand
npm --prefix camille-bot run deploy -- --config ../.github/wrangler.toml --dry-run
git diff --check
git diff --cached --check
```

Check the dry-run bindings against the intended environment. Record results and missing proof in PLANS.md. Never publish during verification.
