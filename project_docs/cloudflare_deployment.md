# Releasing Camille

The [Deploy Camille workflow](../.github/workflows/deploy.yml) owns production. Pull requests and pushes to main build, test and dry-run the Worker without Cloudflare credentials.

1. Obtain explicit release approval for the reviewed main commit. Confirm that main still points at that commit and that validation passed.
2. In GitHub Actions, choose **Deploy Camille**, select **Run workflow** on **main** and enable **Publish to production after validation**. Leaving it off runs validation only.
3. Confirm the run used the approved SHA. Record the deployed version from the publish step and check that GET / returns `Camille Bot is running!`. Verify a signed Slack interaction in the intended workspace.

The workflow reads `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` from GitHub Actions secrets. The [production configuration](../.github/wrangler.toml) preserves existing Worker variables. Keep Slack secrets on the Worker.

If verification fails, stop and inspect the workflow and Cloudflare logs. For rollback, revert the faulty change through a reviewed PR and obtain explicit approval to dispatch the restored main revision. Never publish from a laptop.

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
