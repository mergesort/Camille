/**
 * Slack Events Handler
 *
 * Handles incoming Slack events and routes them to the appropriate feature modules
 */

import type { Logger } from '../logging/logger';
import type { Config } from '../config/config';
import type { KVStore } from '../storage/kv-store';
import { verifySlackSignature } from './utils';
import { processKarmaMessage } from '../../karma';
import { processMessageLinks, processMessageDeletion } from '../../link-tracking';
import { processHelpCommand } from '../../help';
import { processGreeting } from '../../greetings';
import { processMessageForAutoResponse } from '../../auto-responder/auto-responder';
import { processLostHoursMessage } from '../../lost-hours';
import {
  sendSlackMessage,
  sendSlackEphemeralMessage,
  addSlackReaction,
  sendSlackUnfurl,
} from './messaging';
import { isBlueskyUrl, fetchBlueskyPost, formatUnfurl } from '../../bluesky-unfurl';

export interface SlackEventHandlerOptions {
  logger: Logger;
  config: Config;
  storage: KVStore;
}

export async function handleSlackEvent(
  request: Request,
  options: SlackEventHandlerOptions,
  ctx?: Pick<ExecutionContext, 'waitUntil'>,
): Promise<Response> {
  const { config } = options;

  const secret = config.slackSigningSecret;
  if (!secret) return new Response('Service unavailable', { status: 503 });
  const signature = request.headers.get('x-slack-signature');
  const timestamp = request.headers.get('x-slack-request-timestamp');
  const raw = new Uint8Array(await request.arrayBuffer());
  if (!signature || !timestamp || !verifySlackSignature(signature, timestamp, raw, secret)) {
    options.logger.warn('Failed Slack signature verification');
    return new Response('Invalid signature', { status: 401 });
  }

  let body: unknown;
  try {
    body = JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(raw));
  } catch {
    return new Response('Invalid JSON', { status: 400 });
  }
  if (!record(body)) return new Response('Invalid envelope', { status: 400 });

  // Slack's initial URL challenge can arrive before the workspace is attached.
  const verification = body['type'] === 'url_verification';
  if (
    (!verification || 'team_id' in body) &&
    (!config.slackCommunityId || body['team_id'] !== config.slackCommunityId)
  ) {
    options.logger.warn('Rejected Slack workspace');
    return new Response('Forbidden', { status: 403 });
  }
  if (verification) {
    options.logger.debug('Handling Slack URL verification');
    return challenge(body['challenge']);
  }
  const event = body['event'];
  if (body['type'] !== 'event_callback' || !record(event)) return new Response('Ignored');

  const retry = request.headers.get('x-slack-retry-num');
  const reason = request.headers.get('x-slack-retry-reason');
  const eventId = body['event_id'];
  const logger =
    typeof eventId === 'string' && /^Ev[A-Za-z0-9]+$/.test(eventId)
      ? (options.logger.forEvent?.(eventId) ?? options.logger)
      : options.logger;
  logger.info('Authenticated Slack event', {
    retryNum: retry && /^\d{1,3}$/.test(retry) ? Number(retry) : null,
    retryReason:
      reason &&
      [
        'http_timeout',
        'http_error',
        'connection_failed',
        'ssl_error',
        'too_many_redirects',
        'unknown_error',
      ].includes(reason)
        ? reason
        : null,
  });

  const start = Date.now();
  const work = dispatch(event, { ...options, logger }, retry !== null)
    .catch(() => logger.error('Slack event failed'))
    .finally(() =>
      logger.debug('Finished Slack event processing', { durationMs: Date.now() - start }),
    );
  if (ctx) {
    ctx.waitUntil(work);
    logger.debug('Scheduled Slack event and returning acknowledgement');
  } else await work;
  return new Response('Event received');
}

function challenge(value: unknown) {
  return typeof value === 'string'
    ? Response.json({ challenge: value })
    : new Response('Missing challenge', { status: 400 });
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function dispatch(
  event: Record<string, unknown>,
  { logger, storage, config }: SlackEventHandlerOptions,
  retry: boolean,
) {
  const { features, slackApiToken: token } = config;
  const { channel, user, text, ts, type, subtype, previous_message: previous } = event;
  if (
    typeof channel !== 'string' ||
    !channel ||
    event['bot_id'] ||
    event['bot_profile'] ||
    subtype === 'bot_message' ||
    (config.slackBotId && user === config.slackBotId)
  )
    return;

  if (type === 'message' && subtype === 'message_deleted') {
    if (!features.linkTracking) return;
    if (
      record(previous) &&
      typeof previous['text'] === 'string' &&
      typeof previous['ts'] === 'string'
    ) {
      await processMessageDeletion(
        { channel, text: previous['text'], ts: previous['ts'] },
        storage,
        logger,
      );
    } else logger.debug('Skipping deletion without original message');
    return;
  }
  if (!token) {
    logger.error('Missing Slack API token');
    return;
  }
  if (type === 'link_shared') {
    const links = event['links'];
    const messageTs = event['message_ts'];
    if (!features.blueskyUnfurls || !Array.isArray(links) || typeof messageTs !== 'string') return;
    const unfurls: Record<string, ReturnType<typeof formatUnfurl>> = {};
    await Promise.all(
      links.map(async (link: unknown) => {
        if (!record(link) || typeof link['url'] !== 'string' || !isBlueskyUrl(link['url'])) return;
        try {
          const result = await fetchBlueskyPost(link['url'], logger);
          if (result.status === 'success')
            unfurls[link['url']] = formatUnfurl(result.post, result.postUrl);
          else logger.warn('Bluesky post unavailable');
        } catch {
          logger.warn('Bluesky unfurl failed');
        }
      }),
    );
    const unfurlCount = Object.keys(unfurls).length;
    if (unfurlCount) {
      await sendSlackUnfurl({ channel, ts: messageTs, unfurls, token });
      logger.info('Sent Bluesky unfurls', { unfurlCount });
    }
    return;
  }
  if (
    type !== 'message' ||
    typeof ts !== 'string' ||
    typeof text !== 'string' ||
    !text ||
    typeof user !== 'string' ||
    !user
  )
    return;
  const thread = typeof event['thread_ts'] === 'string' ? event['thread_ts'] : undefined;
  const reply = { channel, token, thread_ts: thread || ts };

  // A failed notification must not cancel an unrelated write.
  async function attempt<T>(failure: string, work: () => Promise<T>) {
    try {
      return await work();
    } catch (error) {
      logger.error(failure, error instanceof Error ? error : undefined);
      return undefined;
    }
  }

  if (features.help) {
    const help = await attempt('Help failed', () => processHelpCommand(text, logger, config));
    if (help?.response) {
      await sendSlackEphemeralMessage({ channel, user, token, text: help.response });
      logger.debug('Sent ephemeral help response');
      return;
    }
  }
  const tasks: Promise<unknown>[] = [];
  if (features.greetings) {
    tasks.push(
      attempt('Greeting failed', async () => {
        const greeting = await processGreeting(text, user, logger, config);
        if (greeting.isGreeting && greeting.shouldAddReaction) {
          await attempt('Wave failed', async () => {
            await addSlackReaction({ channel, token, timestamp: ts, reaction: 'wave' });
            logger.debug('Added wave reaction');
          });
        }
        if (greeting.response) {
          await sendSlackMessage({ ...reply, text: greeting.response });
          logger.debug('Sent greeting response');
        }
      }),
    );
  }
  if (features.cleanLinks || features.inclusiveLanguage)
    tasks.push(
      attempt('Failed to send auto-response', async () => {
        const result = await processMessageForAutoResponse(text, user, logger, features);
        if (result.shouldRespond && result.response) {
          await sendSlackMessage({
            ...reply,
            text: result.response,
            unfurl_links: false,
            unfurl_media: false,
          });
          logger.debug('Sent auto-response');
        }
      }),
    );
  if (features.lostHours)
    tasks.push(
      attempt('Lost hours failed', async () => {
        const result = await processLostHoursMessage(text, user, channel, logger, config);
        if (result.response) {
          await sendSlackMessage({ ...reply, text: result.response });
          logger.debug('Sent lost-hours response');
        }
      }),
    );
  if (features.karma)
    tasks.push(
      attempt('Karma failed', async () => {
        const result = await processKarmaMessage(text, user, storage, logger, config);
        const response = result.response;
        if (response)
          await attempt('Failed to send karma response', async () => {
            await sendSlackMessage({
              channel,
              token,
              text: response,
              ...(thread ? { thread_ts: thread } : {}),
            });
            logger.debug('Sent karma response');
          });
        if (result.selfKarmaAttempt) {
          await addSlackReaction({ channel, token, timestamp: ts, reaction: 'blob-lol' });
          logger.debug('Added self-karma reaction');
        }
      }),
    );
  if (features.linkTracking)
    tasks.push(
      attempt('Link tracking failed', async () => {
        const result = await processMessageLinks(
          { channel, user, text, ts, ...(thread ? { thread_ts: thread } : {}) },
          storage,
          logger,
          { suppressContextResponse: retry },
        );
        if (result.response) {
          await sendSlackMessage({ ...reply, text: result.response });
          logger.debug('Sent link context response');
        }
      }),
    );
  await Promise.all(tasks);
}
