# Camille Bot Documentation

## Introduction
Camille Bot is a Slack bot that helps with community management tasks such as monitoring karma, tracking links, providing help, and enhancing community interactions. Built on Cloudflare Workers with TypeScript, it provides a lightweight and efficient solution for Slack communities.

## Core Architecture

### Project Structure
```
camille-bot/
├── src/                  # Source code
│   ├── index.ts          # Main entry point
│   ├── bluesky-unfurl/   # Bluesky post lookup and Slack previews
│   ├── greetings/        # Replies to direct greetings
│   ├── karma/            # Karma tracking functionality
│   ├── link-tracking/    # Link tracking functionality
│   ├── help/             # Help command implementation
│   ├── auto-responder/   # Automatic response functionality
│   ├── shared/           # Shared utilities
│   │   ├── config/       # Configuration management
│   │   ├── logging/      # Logging infrastructure
│   │   ├── slack/        # Slack integration
│   │   └── storage/      # Data persistence
│   └── lost-hours/       # Lost hours tracking
│       └── tests/        # Each module owns its suites and test helpers
├── scripts/              # Development scripts
├── tsconfig.json         # Worker configuration for TypeScript
├── tsconfig.test.json    # Test sources and Vitest config
└── wrangler.jsonc        # Worker bindings and runtime settings

```

### Following a Slack message

The Worker routes Slack requests to `shared/slack/events.ts`. The handler calls `authenticate.ts` to check the signature over the original bytes, parse the envelope and verify the workspace. URL challenges end there. For event callbacks, the handler passes the work to `waitUntil` and acknowledges Slack immediately.

`dispatch.ts` checks the event fields and ignores bot messages. It sends deletions to link tracking, shared links to `bluesky-unfurl/` and regular messages to `message.ts`. Help gets an ephemeral reply. Other enabled features can run concurrently, so a failed greeting won’t prevent a link from being saved. All outbound Slack requests go through `messaging.ts`.

To add a message feature, keep parsing and decisions in its feature folder. Add the switch to `vars.FEATURES`, the feature type and test fixture, then gate the handler and any help text together. Test the feature in its own folder and exercise dispatch with a signed Slack event.

### Technology Stack
- **Runtime**: Cloudflare Workers
- **Language**: TypeScript
- **Storage**: Cloudflare KV
- **Testing**: Vitest
- **Development**: Wrangler & ngrok for local testing

## Key Features

Camille recognizes Slack mentions with or without display labels. Put example commands in inline code or fenced code blocks to keep Camille from acting on them. Send `@camille leaderboard` as a standalone message.

### Karma System
The karma system allows community members to give or take points from each other:

- **Karma Modification**: 
  - `@username++` - Add 1 karma
  - `@username--` - Remove 1 karma
  - `@username += N` - Add N karma (max 10)
  - `@username -= N` - Remove N karma (max 10)
- **Karma Command**: `@camille karma @username` to check karma
- **Leaderboard**: `@camille leaderboard` to see top karma users
- **Response Format**: Uses personality-rich messages with randomized templates:
  - Positive messages for karma increases (e.g., "You rock @user! Now at 5 camillecoins.")
  - Negative messages for karma decreases (e.g., "Tssss @user. Dropped your karma to 3.")
  - Proper "camillecoin/camillecoins" pluralization
Camille skips self-awards and applies at most one change per recipient, even when the same message mentions several people.

### Bluesky previews

Each distinct Bluesky post URL in a shared link event gets one lookup. Camille sends the available previews together. If a post is blocked, missing or malformed, other posts can still appear.

### Link Tracking
Tracks shared links and provides context when links are reshared:

- Detects URLs in messages
- Normalizes URLs to ensure consistent storage (http/https, www prefixes, trailing slashes)
- Stores link sharing context (user, channel, message timestamp)
- Provides cross-channel link notifications. Exceptions match exact hostnames or a specific YouTube video ID. Other sites with similar names still get notifications.
- Creates proper Slack permalinks to original messages
- Handles message deletions to clean up stale link references
- Skips homepages that have only tracking parameters. A search query or a section like `/#support` still counts as a destination.
- Skips the parent and other replies in the current thread when looking for a discussion. A link shared in another thread or channel can still get a reply.

### Autoresponders & Auto-moderation
Provides automatic responses and content moderation for common messages and patterns:

- **Greetings**: Responds with a friendly greeting and wave emoji when users say "hello"
- **Inclusive Language**:
  - Automatically detects non-inclusive language patterns like "hey guys"
  - Provides gentle suggestions for more inclusive alternatives
  - Promotes a welcoming community environment
- **Real-time Monitoring**:
  - Monitors messages in real-time for moderation patterns
  - Provides immediate, constructive feedback
  - Maintains a positive community atmosphere

#### Clean links
Camille posts one thread reply with the links that she can clean. She lists each cleaned link once.
The original message stays in place. Camille skips code examples and links without known tracking parameters.

| Service | Examples of parameters that Camille removes |
| --- | --- |
| X, Twitter, fxtwitter, vxtwitter | `a`, `s`, `t`, `ref_src` |
| Instagram | `igsh`, `igshid`, `igsi`, `stkn` |
| YouTube and YouTube Music | `si`, `is`, `feature` |
| Threads | `xmt`, `igshid` |
| Spotify | `si` |
| Facebook | `mibextid`, `rdid` |
| Reddit | `share_id`, `ref_source` |
| LinkedIn | `trk`, `trackingId` |
| TikTok | `_t`, `_r`, `share_iid` |

On these services, Camille also removes `utm_*` parameters and known click IDs such as `fbclid`.
She keeps the original site, the path, and other parameters.
For example, `https://youtu.be/abc?si=xyz&t=45` becomes `https://youtu.be/abc?t=45`.
The video still starts at 45 seconds.
Links to posts and articles on the X and Twitter sites lose every parameter, because X keeps renaming the one that holds its sharing code.

Link history uses the same rules even when `cleanLinks` is off. Sharing either version of that link points to the same discussion. A link to the same video at `t=90` starts a separate history. Links to different nonstandard ports also stay separate. Camille keeps the original Slack target in the share record and only tracks links Slack wraps in angle brackets.

On other sites, history still ignores `utm_source`, `utm_medium`, `utm_campaign`, `utm_term`, `utm_content` and `utm_id`. It keeps short parameters like `s` and `t` because they can identify a search or a playback time. Camille leaves X redirect queries intact.

### Help System
Provides command guidance to users:

- **Command Format**: `@camille help` 
- Shows available commands and their usage
- Displays as an ephemeral message (visible only to the requesting user)
- Bot-specific command recognition
- Organized sections for:
  - Karma System commands
  - Autoresponder features
  - General help and tips

## Workspace settings

The eight switches in `vars.FEATURES` apply to one workspace per deployment. Set each to `true` or `false`. Help only lists enabled commands.

| Switch | What Camille does when it’s on |
| --- | --- |
| `help` | Replies privately to the person asking for help. |
| `greetings` | Waves and replies in a thread when greeted directly. |
| `inclusiveLanguage` | Suggests alternatives to phrases like “hey guys.” |
| `cleanLinks` | Posts cleaned URLs in a thread without previews. |
| `karma` | Updates scores and answers karma and leaderboard queries. |
| `lostHours` | Updates the topic and purpose of the channel set in `LOST_HOURS_CHANNEL_ID`. Leave the channel unset to skip this feature. |
| `linkTracking` | Records shares and deletions and replies with earlier discussions. Turning it off stops new work. Existing records expire on their own. |
| `blueskyUnfurls` | Unfurls Bluesky posts for Slack’s `link_shared` event. |

## Delivery and storage

Camille verifies the signature over the original bytes before parsing JSON. A missing signing secret returns 503. Missing, invalid or stale signatures return 401. Signed callbacks need the configured workspace ID. Only Slack’s signed URL challenge can omit it.

Camille acknowledges callbacks while the Worker finishes processing them with `waitUntil`. A failed Slack notification doesn’t cancel unrelated writes. Cloudflare samples 10% of requests. For a sampled callback, follow the Slack event ID from acknowledgement through feature decisions, completed Slack sends and background processing time. Link logs identify links by position within the message and report deletion counts. They omit message text, URLs and raw error details. The old diagnostic routes are gone.

Camille stores one share per message under `link:<url-hash>:`. On [message deletion](https://docs.slack.dev/reference/events/message/message_deleted/), she uses the channel and `deleted_ts` to write a single `link:deleted:<message-hash>` marker. It covers every URL in the post, even when Slack omits the original text or someone edited it. Camille still honors older per-link deletion markers until they expire.

Before replying, Camille uses the existing Slack history scopes to check the exact message timestamp with [conversations.history](https://docs.slack.dev/reference/methods/conversations.history/) for posts and [conversations.replies](https://docs.slack.dev/reference/methods/conversations.replies/) for thread replies. A thread parent alone cannot confirm a reply. Camille skips edited posts that no longer contain the link and marks missing messages as deleted. She checks up to three distinct source messages per incoming post. If Slack is unavailable, rate limits the request or denies access, Camille keeps the new share and omits unverified context.

A share expires one week after the Slack message was posted, even if a retry writes it later. Deletion markers last a week from deletion. When comparison rules change, a link whose hash changes starts fresh. Camille skips stored links that no longer match and leaves them to expire. No cleanup job is needed. Camille ignores old `link:<normalized-url>` records and leaves them to expire within a week of their last write. When Slack marks a retry, Camille can finish recording the link without posting another context reply. KV is eventually consistent, so another Worker may briefly see an older result.

Karma ignores malformed amounts like `+= 1.2.3`. It drops the fractional part of a valid amount and caps each change at 10 points. The karma leaderboard uses stored scores. An empty leaderboard and a storage failure produce different replies. Camille writes each score separately, then updates the leaderboard once with the confirmed scores from that message. A leaderboard failure can leave the ranking stale even when individual scores are correct. Camille skips malformed scores instead of overwriting them.

When two lost-hours commands overlap in the same Worker instance, the second gets a busy reply before it reads the topic. The guard ends after the topic and purpose writes, including failures. It cannot coordinate other instances or manual edits. Simultaneous writes from separate instances can still overwrite each other. Repeated events can count twice.

For lost hours, the topic holds the total. Write it as `1286.5` or `1,286.5`. Commands accept positive decimal amounts up to 1000, including `+= 1,000`. Separate any explanation from the amount with a space. Camille checks the whole amount before reading the topic and keeps decimal totals exact across updates. Camille leaves the topic and purpose alone if the commas are misplaced. If the topic changed but the purpose update failed, correct the purpose without repeating the command. If Slack didn’t confirm the topic update, check the topic before retrying.

## Troubleshooting a callback

In Cloudflare Workers logs, find `Authenticated Slack event` and follow its `eventId` through `Finished Slack event processing`. When Slack omits a usable ID, Camille assigns one for that delivery. The completion entry records `durationMs` even when a feature failed. Check earlier warnings and errors for the same ID. Sampling means a missing trace alone cannot establish whether Slack delivered an event.

| Signal | What to check |
| --- | --- |
| `retryNum` or `retryReason` | Look for earlier deliveries of the same event. A retry can intentionally skip a link context reply. |
| `SlackHttpError` with `status` 429 | Slack rate limited the request. Check which operation failed before repeating any command. |
| `MissingScopeError` or `SlackRejection` | Check the app permissions and channel access for that operation. |
| `Finished karma adjustments` | Compare `requestedCount` with `appliedCount`. Check individual scores before repeating any award. |
| `Failed to update karma leaderboard` | Confirmed scores were saved. Do not resubmit the awards to repair the ranking. |
| `Lost-hours command completed` | For `partial`, reconcile the purpose with the saved topic. For `uncertain`, read the topic before deciding whether another update is needed. |

Use the event ID and operation when reporting an incident. Keep message bodies, full links, tokens and raw error responses out of reports.

## Environment Variables
The following environment variables are required:
- `API_HOST`: The host URL for the API
- `SLACK_API_TOKEN`: Slack API token
- `SLACK_BOT_ID`: The bot's Slack User ID (for command recognition)
- `SLACK_COMMUNITY_ID`: Slack workspace ID
- `SLACK_SIGNING_SECRET`: Slack signing secret for request verification

## Development and testing

Follow the [workspace instructions](../README.md#getting-started), [Slack testing guide](local_testing.md) and [release procedure](cloudflare_deployment.md).

## Security Considerations
- Slack request signatures are verified to prevent spoofing
- Sensitive configuration is stored in environment variables
- Request timestamps are checked to prevent replay attacks
- Bot ID verification ensures commands are processed only when explicitly mentioned

## Future Enhancements
- Enhanced auto-moderation capabilities:
  - Additional language patterns and responses
  - Customizable moderation rules
  - Community feedback integration
- Expanded admin tooling:
  - Admin dashboard for community insights
  - Automated moderation reports
  - Custom admin commands
- Message threading and context awareness
- Community engagement metrics
- Advanced reporting and insights
