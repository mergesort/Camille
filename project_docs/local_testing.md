# Local Testing Guide for Camille Bot

This guide will walk you through setting up and testing the Camille Bot locally.

## Prerequisites

- Complete the [workspace setup](../README.md#getting-started) with Node 24 and pnpm.

- [ngrok](https://ngrok.com/) installed (for exposing local server to Slack)
- A Slack workspace where you have permission to create apps

## Step 1: Set Up a Slack App

1. Go to [https://api.slack.com/apps](https://api.slack.com/apps) and click "Create New App"
2. Choose "From scratch" 
3. Give your app a name (e.g., "Camille Bot Dev") and select your development workspace
4. Click "Create App"

### Configure App Permissions

1. In the sidebar, navigate to "OAuth & Permissions"
2. Scroll down to "Scopes" and add the following Bot Token Scopes:
   - `channels:history` - View messages in public channels
   - `channels:read` - View basic channel info and list channels (required for lost-hours feature)
   - `channels:write.topic` - Set the topic of public channels (required for lost-hours feature)
   - `chat:write` - Send messages as the app
   - `chat:write.customize` - Send messages with a customized username and avatar
   - `chat:write.public` - Send messages to channels the bot isn't a member of
   - `groups:history` - View messages in private channels
   - `groups:read` - View basic information about private channels
   - `groups:write` - Manage private channels and create new ones
   - `im:history` - View messages in direct messages
   - `mpim:history` - View messages in group direct messages
   - `reactions:read` - Verify the original message before sending link context
   - `reactions:write` - Add and edit emoji reactions
   - For Bluesky previews, add `links:read` and `links:write`, register `bsky.app` for unfurling and subscribe to `link_shared`.
   - `users:read` - View people in the workspace

## Step 2: Configure Local Environment

Copy `camille-bot/.dev.vars.example` to `camille-bot/.dev.vars`. Fill in the test bot token, signing secret and bot user ID. The lost-hours channel is optional. Add `SLACK_COMMUNITY_ID` and `API_HOST` for your test workspace to override the tracked values. Keep this file private.

### Getting Your Slack Community ID

The Slack Community ID (also called Workspace ID) is a unique identifier for your Slack workspace:

1. Open Slack in a web browser (not the desktop app)
2. Look at the URL in your browser - it will be in this format:
   `https://app.slack.com/client/T01234ABCD/...`
3. The part that starts with `T` followed by alphanumeric characters (e.g., `T01234ABCD`) is your Slack Community ID
4. Alternatively, you can also find your workspace ID:
   - Go to your Slack administration page: `https://[your-workspace].slack.com/admin`
   - Scroll down to find the Workspace ID listed in the "About this workspace" section

### Getting Your Slack API Token

The Slack API Token (Bot User OAuth Token) is used for authenticating API requests:

1. Go to your Slack App page at [https://api.slack.com/apps](https://api.slack.com/apps)
2. Select your app
3. In the sidebar, click on "OAuth & Permissions"
4. Look for the "Bot User OAuth Token" section - this token starts with `xoxb-`
5. Copy this token and paste it into your `.dev.vars` file as the `SLACK_API_TOKEN` value
   - Note: If you haven't installed the app to your workspace yet, you'll need to do that first by clicking "Install to Workspace" at the top of the OAuth & Permissions page

### Slack Signing Secret

The Signing Secret is used to verify that requests are coming from Slack:

1. Go to your Slack App page
2. In the sidebar, click on "Basic Information"
3. Scroll down to the "App Credentials" section
4. Look for "Signing Secret" and click "Show" to reveal it
5. Copy this secret and paste it into your `.dev.vars` file as the `SLACK_SIGNING_SECRET` value

## Step 3. Start the local Worker

Run `pnpm dev` from the repository root. Wrangler uses local KV without creating a remote namespace. To expose the Worker to Slack, stop the local server and run `pnpm dev-local` with an authenticated ngrok CLI. The script starts a tunnel on port 8787, prints the event URL, then starts Wrangler. It leaves local configuration unchanged.

Use a disposable test workspace. Unsigned requests should return 401. A signed event from a different workspace should return 403. Keep the tunnel private to your test where possible and stop it immediately after testing.

## Step 4: Enable Event Subscriptions

Now that you have a running server and public URL, you can configure Slack event subscriptions:

1. In the Slack app settings sidebar, click on "Event Subscriptions"
2. Toggle "Enable Events" to On
3. For the Request URL, enter your ngrok URL followed by `/slack/events` 
   (e.g., `https://a1b2c3d4.ngrok.io/slack/events`)
4. Slack will verify the URL by sending a challenge request to your server
   - If verification succeeds, you'll see a green checkmark
   - If it fails, make sure your local server is running and the URL is correct
   - Check your server logs for any errors during verification
5. Once verified, under "Subscribe to bot events", add the following events:
   - `message.channels` - When a message is posted to a channel
   - `message.groups` - When a message is posted to a private channel
   - `message.im` - When a message is posted in a direct message
   - `reaction_added` - When a reaction is added to a message
   - `reaction_removed` - When a reaction is removed from a message
6. Click "Save Changes" at the bottom of the page

## Step 5: Install App to Workspace

1. In the sidebar, click on "Install App"
2. Click "Install to Workspace"
3. Review the permissions and click "Allow"
4. After installation, note your "Bot User OAuth Token" - you'll need this for configuration
5. Update your `.dev.vars` file with this token:
   ```
   SLACK_API_TOKEN=xoxb-your-bot-token
   ```
6. Restart your local development server to pick up the new token

## Step 6: Test the Bot

1. Go to a channel in your Slack workspace where the bot is installed
2. Send a test message to verify the bot is receiving events
3. When you send a message, you should see event logs in your local server console

### Testing Feature Modules

As you implement each feature module, you can test them individually:

1. **Karma System**: Send messages with `++`, `--`, `+= N`, or `-= N` operators
2. **Link Tracking**: Share URLs in channels and verify they're being tracked
3. **Auto-Responder/Moderation**: Trigger phrases like "hey guys" to test responses

## Troubleshooting

- **Events not being received**: 
  - Check that your ngrok URL is correct and that the Slack app has the necessary event subscriptions
  - Each time you restart ngrok, you'll get a new URL and need to update the Request URL in Slack
  - Our `dev-local` script handles this automatically, but you'll still need to update your Slack app configuration

- **Authentication errors**: Verify your Bot Token and Signing Secret

- **Local server errors**: Check the console output for specific error messages

- **Slack URL verification fails**: 
  - Make sure your server is properly handling the challenge request
  - Check your logs to see if the request is reaching your server
  - Try restarting your development server and ngrok
  - If using the default implementation, ensure the handleSlackEvent function is being called

See [contributor commands](../README.md#contributing) for Vitest and local verification. Production changes follow the [release guide](cloudflare_deployment.md).
