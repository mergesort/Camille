# Releasing Camille

The [Camille workflow](../.github/workflows/deploy.yml) validates every PR and push to main. Its default manual operation, `validate`, also leaves production untouched. Only the release step receives the GitHub secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. Keep Slack secrets on the Worker. Review the [tracked bindings](../camille-bot/wrangler.jsonc) before release.

1. Obtain explicit approval for the main commit or rollback target. Confirm the current deployment serves one version at 100%. Record its deployment and version UUIDs from Cloudflare or the last successful job summary.
2. In GitHub Actions choose **Camille → Run workflow** on **main**. Select **deploy** for the approved commit. For **rollback**, supply the full target version UUID and the current deployment UUID in `expected_deployment_id`. A rollback requires its own approval.
3. The workflow checks the account and preview, verifies main and the active deployment again, then changes traffic. Both operations share the production lock. Version promotion does not change routes or triggers.
4. Check the job summary for the active version, deployment ID and smoke tests. Verify a Slack interaction in the intended workspace and record the result.

If a check fails after promotion, inspect the active deployment before taking further action. A failed run can already have changed traffic. No automatic rollback occurs. If a historical version has no preview, revert through a reviewed PR and obtain approval to deploy it. Never publish from a laptop.

## Configuring a separate installation

The production workflow is restricted to mergesort/Camille. A fork needs its own Worker, KV namespace, secrets and repository guard. Never reuse the production bindings.

### Slack app configuration

1. Go to your Slack App's configuration page
2. Navigate to "Event Subscriptions"
3. Update the Request URL to your Cloudflare Worker URL plus the endpoint path:
   ```
   https://camille-bot.your-subdomain.workers.dev/slack/events
   ```
4. Slack will verify the URL to ensure it responds correctly
