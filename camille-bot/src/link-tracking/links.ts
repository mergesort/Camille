import type { SlackMessage } from '../shared/slack/types';
/**
 * Link Tracking
 *
 * Handles detection, storage, and contextual responses for shared links in messages
 */

import type { Logger } from '../shared/logging/logger';
import type { KVStore } from '../shared/storage/kv-store';
import {
  type LinkData,
  getLinkData,
  hasProcessedLinkShare,
  normalizeUrl,
  recordLinkDeletion,
  storeLink,
} from './storage';
import { parseWebUrl } from '../shared/links/url-utils';
import { extractLinks } from './extract-links';

// Hosts that are allowlisted and shouldn't trigger "previously shared" notifications
const ALLOWLISTED_HOSTS = [
  'apple.com',
  'developer.apple.com',
  'iosdevelopers.slack.com',
  'iosfolks.com',
  'mlb.tv',
];

function distinctLinks(urls: string[]) {
  return new Map(urls.map((url) => [normalizeUrl(url), url]));
}

function suppressContext(normalizedUrl: string) {
  const url = parseWebUrl(normalizedUrl);
  if (!url) return false;
  return (
    ALLOWLISTED_HOSTS.includes(url.hostname) ||
    (url.hostname === 'youtube.com' &&
      url.pathname === '/watch' &&
      url.searchParams.get('v') === 'dQw4w9WgXcQ')
  );
}

// Bound Slack reads even when a popular link has many stale shares.
const MAX_SOURCE_LOOKUPS = 3;
export interface LinkProcessingResult {
  linksFound: string[];
  response?: string | undefined;
}

interface LinkProcessingOptions {
  suppressContextResponse?: boolean;
  readSource: (share: LinkData) => Promise<string | null>;
}

const activeMessageProcessing = new Map<string, Promise<LinkProcessingResult>>();

/**
 * Process message for links and provide context if they've been shared before
 */
export async function processMessageLinks(
  message: SlackMessage,
  storage: KVStore,
  logger: Logger,
  options: LinkProcessingOptions,
): Promise<LinkProcessingResult> {
  const processingKey = `${message.channel}\0${message.ts}`;
  const activeProcessing = activeMessageProcessing.get(processingKey);
  if (activeProcessing) {
    logger.debug('Joining concurrent link processing');
    const result = await activeProcessing;
    return { linksFound: result.linksFound };
  }

  const processing = processMessageLinksOnce(message, storage, logger, options);
  activeMessageProcessing.set(processingKey, processing);

  try {
    return await processing;
  } finally {
    activeMessageProcessing.delete(processingKey);
  }
}

async function processMessageLinksOnce(
  message: SlackMessage,
  storage: KVStore,
  logger: Logger,
  options: LinkProcessingOptions,
): Promise<LinkProcessingResult> {
  const linksFound = extractLinks(message.text);
  logger.debug('Extracted message links', { linkCount: linksFound.length });
  if (!linksFound.length) return { linksFound };

  // Slack can display the same URL several ways. Only write each KV key once.
  const uniqueLinks = distinctLinks(linksFound);
  const verify = sourceVerifier(options.readSource, storage, logger);
  const responses = await Promise.all(
    [...uniqueLinks].map(async ([normalizedUrl, url], linkIndex) => {
      const meta = { linkIndex };
      const needsContext = !options.suppressContextResponse && !suppressContext(normalizedUrl);

      let processed;
      try {
        processed = await hasProcessedLinkShare(url, message.channel, message.ts, storage);
      } catch (error) {
        logger.error(
          'Failed to check link share',
          error instanceof Error ? error : undefined,
          meta,
        );
        return;
      }
      if (processed) {
        logger.debug('Skipping previously recorded share or deletion', meta);
        return;
      }

      try {
        const stored = await storeLink(
          url,
          {
            url,
            channelId: message.channel,
            messageId: message.ts,
            userId: message.user,
            timestamp: new Date().toISOString(),
            thread_ts: message.thread_ts,
          },
          storage,
        );
        logger.debug(stored ? 'Stored link share' : 'Skipped share outside retention window', meta);
      } catch (error) {
        logger.error('Failed to store link', error instanceof Error ? error : undefined, meta);
      }
      if (!needsContext) {
        logger.debug(
          options.suppressContextResponse
            ? 'Skipped link context on retry'
            : 'Skipped allowlisted link context',
          meta,
        );
        return;
      }
      try {
        const previous = await getLinkData(url, storage, {
          current: message,
          accept: (share) => verify(share, normalizedUrl),
        });
        if (!previous) {
          logger.debug('No previous link share', meta);
          return;
        }
        logger.debug('Prepared link context', { linkIndex, threaded: Boolean(previous.thread_ts) });
        return formatLinkContext(message, previous);
      } catch (error) {
        logger.error(
          'Failed to verify link history',
          error instanceof Error ? error : undefined,
          meta,
        );
        return;
      }
    }),
  );

  const context = new Set(responses.filter((response) => response !== undefined));
  logger.debug('Link processing complete', {
    foundLinks: linksFound.length,
    contextResponses: context.size,
  });
  return { linksFound, response: [...context].join('\n') || undefined };
}

function sourceVerifier(
  readSource: LinkProcessingOptions['readSource'],
  storage: KVStore,
  logger: Logger,
) {
  // A single Slack post can account for several different URLs.
  const sources = new Map<string, Promise<Set<string>>>();
  return async function verify(share: LinkData, url: string) {
    const { channelId: channel, messageId: ts } = share;
    const key = channel + '\0' + ts;
    let source = sources.get(key);
    if (!source) {
      if (sources.size >= MAX_SOURCE_LOOKUPS) throw new Error('Link source lookup limit reached');
      source = readSource(share).then(async (text) => {
        if (text === null) {
          await processMessageDeletion({ channel, ts }, storage, logger);
          return new Set<string>();
        }
        return new Set(extractLinks(text).map(normalizeUrl));
      });
      sources.set(key, source);
    }
    return (await source).has(url);
  };
}

function formatLinkContext(message: SlackMessage, previous: LinkData): string {
  const { channelId, messageId, thread_ts, userId } = previous;
  const sameChannel = channelId === message.channel;
  if (sameChannel && thread_ts && thread_ts === message.thread_ts) {
    return `:camille-hi-there: That link was previously shared in this thread by <@${userId}>`;
  }

  let reference = '';
  if (channelId && messageId) {
    const permalink = `https://slack.com/archives/${channelId}/p${messageId.replace('.', '')}`;
    const query = thread_ts ? `?thread_ts=${thread_ts}&cid=${channelId}` : '';
    reference = ` <${permalink}${query}|this message>`;
  }
  const location = sameChannel ? 'this channel' : `<#${channelId}>`;
  return `:camille-hi-there: That link is also being discussed in${reference} in ${location}`;
}

export async function processMessageDeletion(
  message: Pick<SlackMessage, 'channel' | 'ts'>,
  storage: KVStore,
  logger: Logger,
): Promise<void> {
  try {
    await recordLinkDeletion(message.channel, message.ts, storage);
    logger.debug('Link deletion complete', { deletedCount: 1 });
  } catch (error) {
    logger.error('Failed to record link deletion', error instanceof Error ? error : undefined);
  }
}
