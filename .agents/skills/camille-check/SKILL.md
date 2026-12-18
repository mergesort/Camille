---
name: camille-check
description: Verify a Camille change locally before review, including Slack delivery, feature switches and Worker configuration.
---

Read both AGENTS.md files and look through the changes, including anything you haven’t staged or added to Git yet.

Start with the tests for the feature you’re working on. Run `npm --prefix camille-bot test -- --runInBand --testPathPattern=<feature>` from the root, replacing `<feature>` with the feature name.

If you’re changing how Camille responds to Slack, use signed fixtures and mock the calls back to Slack. Does the reply show up where you’d expect it to? What happens if Slack sends the same event twice? If you turn the feature off, make sure it doesn’t send anything to Slack or write to KV.

Follow the setup instructions in AGENTS.md, then run these from the root.

```sh
npm --prefix camille-bot run build
npm --prefix camille-bot test -- --runInBand
npm --prefix camille-bot run deploy -- --config ../.github/wrangler.toml --dry-run
git diff --check
git diff --cached --check
```

Make sure the bindings in the dry run match the environment you’re working on. Add what you checked and anything you couldn’t verify to PLANS.md. Don’t deploy Camille as part of this check.
