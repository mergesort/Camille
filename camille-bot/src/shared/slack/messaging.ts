import { isRecord } from '../validation';
import { MissingScopeError } from './errors';

// Re-export for backwards compatibility
export { MissingScopeError } from './errors';

export class SlackRejection extends Error {}

async function slackRequest(
  method: string,
  token: string,
  operation: string,
  scope: string,
  payload?: object,
): Promise<Record<string, unknown>> {
  const response = await fetch('https://slack.com/api/' + method, {
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    ...(payload ? { method: 'POST', body: JSON.stringify(payload) } : { method: 'GET' }),
  });
  if (!response.ok) throw new Error(operation + ' failed with HTTP ' + response.status);
  const data = await response.json<unknown>();
  if (!isRecord(data)) throw new Error('Invalid Slack response');
  const { ok, error, needed } = data;
  if (ok === true) return data;
  if (ok !== false || typeof error !== 'string' || !error) {
    throw new Error('Invalid Slack response');
  }
  if (error === 'missing_scope')
    throw new MissingScopeError(typeof needed === 'string' && needed ? needed : scope, operation);
  // Slack can report either error after applying a write, so the outcome is unknown.
  const message = operation + ': ' + error;
  if (error === 'internal_error' || error === 'fatal_error') throw new Error(message);
  throw new SlackRejection(message);
}

export async function getSlackUserName(id: string, token: string) {
  const data = await slackRequest(
    'users.info?user=' + encodeURIComponent(id),
    token,
    'Failed to get user info',
    'users:read',
  );
  const user = data['user'];
  if (!isRecord(user)) return undefined;
  const { real_name, name } = user;
  if (typeof real_name === 'string' && real_name) return real_name;
  return typeof name === 'string' ? name : undefined;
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
  const channelData = data['channel'];
  const field = isRecord(channelData) ? channelData['topic'] : undefined;
  const topic = isRecord(field) ? field['value'] : undefined;
  if (typeof topic !== 'string') throw new Error('Missing channel topic');
  return { topic };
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
