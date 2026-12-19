import * as v from 'valibot';
import { MissingScopeError, SlackHttpError } from './errors';

const optionalText = v.fallback(v.optional(v.string()), undefined);
const resultSchema = v.object({
  ok: v.boolean(),
  error: optionalText,
  needed: optionalText,
  messages: v.optional(v.unknown()),
  has_more: v.optional(v.unknown()),
  response_metadata: v.optional(v.unknown()),
  user: v.optional(v.unknown()),
  channel: v.optional(v.unknown()),
});
const userSchema = v.object({ real_name: optionalText, name: optionalText });
const topicSchema = v.object({ topic: v.object({ value: v.string() }) });

// Re-export for backwards compatibility
export { MissingScopeError } from './errors';

export class SlackRejection extends Error {
  override name = 'SlackRejection';
  constructor(
    message: string,
    readonly code?: string,
  ) {
    super(message);
  }
}

async function slackRequest(
  method: string,
  token: string,
  operation: string,
  scope: string,
  payload?: object,
) {
  const response = await fetch('https://slack.com/api/' + method, {
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    ...(payload ? { method: 'POST', body: JSON.stringify(payload) } : { method: 'GET' }),
  });
  if (!response.ok) throw new SlackHttpError(operation, response.status);
  const result = v.safeParse(resultSchema, await response.json());
  if (!result.success) throw new Error('Invalid Slack response');
  const data = result.output;
  const { ok, error, needed } = data;
  if (ok) return data;
  if (!error) throw new Error('Invalid Slack response');
  if (error === 'missing_scope') throw new MissingScopeError(needed || scope, operation);
  // Slack can report either error after applying a write, so the outcome is unknown.
  const message = operation + ': ' + error;
  if (error === 'internal_error' || error === 'fatal_error') throw new Error(message);
  throw new SlackRejection(message, error);
}

const historySchema = v.object({
  messages: v.array(
    v.object({
      ts: v.string(),
      channel: v.optional(v.string()),
      text: v.optional(v.string()),
      subtype: v.optional(v.string()),
    }),
  ),
  has_more: v.optional(v.boolean()),
  response_metadata: v.optional(v.object({ next_cursor: v.optional(v.string()) })),
});

export async function readSlackMessage(
  channel: string,
  timestamp: string,
  token: string,
  thread?: string,
) {
  const parent = thread && thread !== timestamp ? thread : undefined;
  // A replies page can include the parent alongside the requested reply.
  const query = new URLSearchParams({
    channel,
    oldest: timestamp,
    latest: timestamp,
    inclusive: 'true',
    limit: parent ? '2' : '1',
  });
  if (parent) query.set('ts', parent);
  const method = parent ? 'conversations.replies' : 'conversations.history';
  try {
    const result = await slackRequest(
      method + '?' + query.toString(),
      token,
      'Failed to verify link source',
      'conversation history',
    );
    const page = v.parse(historySchema, result);
    if (page.messages.some((item) => item.channel !== undefined && item.channel !== channel))
      throw new Error('Unexpected Slack channel');
    const message = page.messages.find((item) => item.ts === timestamp);
    if (!message) {
      if (
        page.has_more === false &&
        !page.response_metadata?.next_cursor &&
        page.messages.every((item) => item.ts === parent)
      )
        return null;
      throw new Error('Incomplete Slack history');
    }
    if (message.subtype === 'tombstone' || message.subtype === 'message_deleted') return null;
    if (message.text === undefined) throw new Error('Missing Slack message text');
    return message.text;
  } catch (error) {
    if (error instanceof SlackRejection && error.code === 'message_not_found') return null;
    throw error;
  }
}

export async function getSlackUserName(id: string, token: string) {
  const data = await slackRequest(
    'users.info?user=' + encodeURIComponent(id),
    token,
    'Failed to get user info',
    'users:read',
  );
  const result = v.safeParse(userSchema, data.user);
  return result.success ? result.output.real_name || result.output.name : undefined;
}

/**
 * Send a message to a Slack channel
 */
export async function sendSlackMessage(options: {
  channel: string;
  text: string;
  thread_ts?: string;
  token: string;
  unfurl_links?: boolean;
  unfurl_media?: boolean;
}): Promise<void> {
  const { channel, text, thread_ts, token, unfurl_links = true } = options;

  const payload = {
    channel,
    text,
    ...(thread_ts ? { thread_ts } : {}),
    unfurl_links,
    unfurl_media: options.unfurl_media,
  };

  await slackRequest('chat.postMessage', token, 'Sending Slack message', 'chat:write', payload);
}

/**
 * Send an ephemeral message to a specific user in a Slack channel
 * This message will only be visible to the specified user
 */
export async function sendSlackEphemeralMessage(options: {
  channel: string;
  text: string;
  user: string;
  token: string;
  unfurl_links?: boolean;
}): Promise<void> {
  const { channel, text, user, token, unfurl_links = true } = options;

  const payload = {
    channel,
    text,
    user,
    unfurl_links,
  };

  await slackRequest(
    'chat.postEphemeral',
    token,
    'Sending Slack ephemeral message',
    'chat:write',
    payload,
  );
}

/**
 * Add a reaction emoji to a message
 */
export async function addSlackReaction(options: {
  channel: string;
  timestamp: string;
  reaction: string;
  token: string;
}): Promise<void> {
  const { channel, timestamp, reaction, token } = options;

  const payload = {
    channel,
    timestamp,
    name: reaction,
  };

  await slackRequest('reactions.add', token, 'Adding Slack reaction', 'reactions:write', payload);
}

/**
 * Get a Slack channel's information including topic
 */
export async function getSlackChannelInfo(options: {
  channel: string;
  token: string;
}): Promise<{ topic: string }> {
  const { channel, token } = options;

  const data = await slackRequest(
    'conversations.info?channel=' + encodeURIComponent(channel),
    token,
    'Failed to get channel info',
    'channels:read',
  );
  const result = v.safeParse(topicSchema, data.channel);
  if (!result.success) throw new Error('Missing channel topic');
  return { topic: result.output.topic.value };
}

/**
 * Update a Slack channel's topic
 */
export async function updateSlackChannelTopic(options: {
  channel: string;
  topic: string;
  token: string;
}): Promise<void> {
  const { channel, topic, token } = options;

  const payload = {
    channel,
    topic,
  };

  await slackRequest(
    'conversations.setTopic',
    token,
    'Failed to update channel topic',
    'channels:write.topic',
    payload,
  );
}

/**
 * Update a Slack channel's description (purpose)
 */
export async function updateSlackChannelDescription(options: {
  channel: string;
  purpose: string;
  token: string;
}): Promise<void> {
  const { channel, purpose, token } = options;

  const payload = {
    channel,
    purpose,
  };

  await slackRequest(
    'conversations.setPurpose',
    token,
    'Failed to update channel description',
    'channels:write.topic',
    payload,
  );
}

/**
 * Unfurl attachment type for chat.unfurl API
 */
export interface UnfurlAttachment {
  title?: string;
  title_link?: string;
  author_name?: string;
  author_icon?: string;
  author_link?: string;
  text?: string;
  image_url?: string;
  thumb_url?: string;
  color?: string;
  footer?: string;
  footer_icon?: string;
  ts?: number;
}

/**
 * Send unfurls for links shared in a Slack message
 */
export async function sendSlackUnfurl(options: {
  channel: string;
  ts: string;
  unfurls: Record<string, UnfurlAttachment>;
  token: string;
}): Promise<void> {
  const { channel, ts, unfurls, token } = options;

  const payload = {
    channel,
    ts,
    unfurls,
  };

  await slackRequest('chat.unfurl', token, 'Failed to unfurl links', 'links:write', payload);
}
