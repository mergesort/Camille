# Releasing Camille

The [Camille workflow](../.github/workflows/deploy.yml) validates every PR and push to main. Its default manual operation, `validate`, also leaves production untouched. Only the release step receives the GitHub secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. Keep Slack secrets on the Worker. Review the [tracked bindings](../camille-bot/wrangler.jsonc) before release.

1. Obtain explicit approval for the main commit or rollback target. Confirm the current deployment serves one version at 100%. Record its deployment and version UUIDs from Cloudflare or the last successful job summary.
2. In GitHub Actions choose **Camille → Run workflow** on **main**. Select **deploy** for the approved commit. For **rollback**, supply the full target version UUID and the current deployment UUID in `expected_deployment_id`. A rollback requires its own approval.
3. The workflow checks the account and preview, verifies main and the active deployment again, then changes traffic. Both operations share the production lock. Version promotion does not change routes or triggers.
4. Check the job summary for the active version, deployment ID and smoke tests. Verify a Slack interaction in the intended workspace and record the result.

If a check fails after promotion, inspect the active deployment before taking further action. A failed run can already have changed traffic. No automatic rollback occurs. If a historical version has no preview, revert through a reviewed PR and obtain approval to deploy it. Never publish from a laptop.

## Configuring a separate installation

Each community needs its own Slack app, Worker and KV namespace. The checked-in settings point to the original installation. Start with the [local setup](local_testing.md) and a disposable workspace.

1. In your fork, change the Worker name, `vars.SLACK_COMMUNITY_ID`, `vars.API_HOST` and the IDs for the `kv` binding in [wrangler.jsonc](../camille-bot/wrangler.jsonc). Use separate storage for previews. Keep the binding name `kv`.
2. Choose the [features](documentation.md#workspace-settings) your community wants. To try cleanup without keeping a history, enable `cleanLinks` and disable `linkTracking`. For link context, grant the bot `reactions:read` and reinstall the Slack app if you changed its scopes. Leave lost hours off until you have a channel with a total in its topic.
3. Run `pnpm test workspace.test` from the repository root. It checks feature names and boolean values, the workspace ID format, KV settings and misplaced Slack secrets. It cannot verify account ownership or installed permissions. Run `pnpm types:generate` and `pnpm check` before committing your settings and generated bindings.
4. Configure your own Worker secrets for `SLACK_API_TOKEN`, `SLACK_SIGNING_SECRET`, `SLACK_BOT_ID` and, if enabled, `LOST_HOURS_CHANNEL_ID`. Keep local values in the ignored `camille-bot/.dev.vars`. Use the bot user ID for mentions.
5. Before enabling releases in a fork, update the repository checks in [deploy.yml](../.github/workflows/deploy.yml) and [release.sh](../scripts/release.sh), the expected Worker name and smoke-test host in the release script, and the account fingerprint in [check-account.sh](../scripts/check-account.sh). Use the SHA-256 hex digest of your account ID without a trailing newline. Adapt the corresponding [release fixtures](../scripts/release.test.sh) and run `pnpm test:release`. Keep explicit dispatch and the account check in place.

The release workflow expects an existing Worker with one active version serving all traffic. A new installation needs a separately authorized initial deployment through its own GitHub Actions workflow. The upstream workflow cannot provision a fork. Run `validate` before authorizing any release.

### Slack app configuration

1. Go to your Slack App's configuration page
2. Navigate to "Event Subscriptions"
3. Update the Request URL to your Cloudflare Worker URL plus the endpoint path:
   ```
   https://camille-bot.your-subdomain.workers.dev/slack/events
   ```
4. Slack will verify the URL to ensure it responds correctly
