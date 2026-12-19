import type { SlackEventHandlerOptions, SlackMessage } from './types';
import { isRecord } from '../validation';
import { processMessageDeletion } from '../../link-tracking';
import { unfurlBlueskyLinks } from '../../bluesky-unfurl';
import { handleMessage } from './message';

type SlackEvent =
  | { type: 'message'; message: SlackMessage }
  | { type: 'message_deleted'; channel: string; ts: string }
  | { type: 'link_shared'; channel: string; ts: string; urls: string[] };

function decodeEvent(
  event: Record<string, unknown>,
  botId: string | undefined,
): SlackEvent | undefined {
  const { channel, user, text, ts, type, subtype, previous_message: previous } = event;
  if (typeof channel !== 'string' || !channel) return;
  if (type === 'message' && subtype === 'message_deleted') {
    // The envelope's ts belongs to the deletion, not the original post.
    const deleted = event['deleted_ts'] ?? (isRecord(previous) ? previous['ts'] : undefined);
    if (typeof deleted !== 'string' || !deleted) return;
    return { type: 'message_deleted', channel, ts: deleted };
  }
  if (
    event['bot_id'] ||
    event['bot_profile'] ||
    subtype === 'bot_message' ||
    (botId && user === botId)
  )
    return;

  if (type === 'link_shared') {
    const links = event['links'];
    const messageTs = event['message_ts'];
    if (!Array.isArray(links) || typeof messageTs !== 'string' || !messageTs) return;
    const urls: string[] = [];
    for (const link of links) {
      if (isRecord(link) && typeof link['url'] === 'string') urls.push(link['url']);
    }
    return { type, channel, ts: messageTs, urls };
  }
  if (
    type !== 'message' ||
    typeof ts !== 'string' ||
    !ts ||
    typeof text !== 'string' ||
    !text ||
    typeof user !== 'string' ||
    !user
  )
    return;
  const thread = event['thread_ts'];
  return {
    type,
    message: {
      channel,
      user,
      text,
      ts,
      ...(typeof thread === 'string' && thread ? { thread_ts: thread } : {}),
    },
  };
}

export async function dispatch(
  raw: Record<string, unknown>,
  options: SlackEventHandlerOptions,
  retry: boolean,
) {
  const { config, storage, logger } = options;
  const event = decodeEvent(raw, config.slackBotId);
  if (!event) return;
  const { features, slackApiToken: token } = config;

  // Deletions only touch KV and must work even when Slack writes are unavailable.
  if (event.type === 'message_deleted') {
    if (!features.linkTracking) return;
    await processMessageDeletion(event, storage, logger);
    return;
  }
  if (!token) {
    logger.error('Missing Slack API token');
    return;
  }
  if (event.type === 'link_shared') {
    if (features.blueskyUnfurls)
      await unfurlBlueskyLinks({
        channel: event.channel,
        ts: event.ts,
        urls: event.urls,
        token,
        logger,
      });
    return;
  }
  await handleMessage(event.message, options, token, retry);
}
