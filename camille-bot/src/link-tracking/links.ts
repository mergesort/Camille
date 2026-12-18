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
import { stripSlackCode, SLACK_FORMATTED_URL_REGEX } from '../shared/regex/patterns';
import { isBareDomainUrl } from '../shared/links/url-utils';

// Hosts that are allowlisted and shouldn't trigger "previously shared" notifications
export const ALLOWLISTED_HOSTS = [
  'apple.com',
  'developer.apple.com',
  'iosdevelopers.slack.com',
  'iosfolks.com',
  'mlb.tv',
  'youtube.com/watch?v=dQw4w9WgXcQ',
];

// Interface for link processing result
export interface LinkProcessingResult {
  linksFound: string[];
  response?: string | undefined;
}

interface LinkMessage {
  text: string;
  ts: string;
  channel: string;
  user: string;
  thread_ts?: string;
}

interface LinkProcessingOptions {
  suppressContextResponse?: boolean;
}

const activeMessageProcessing = new Map<string, Promise<LinkProcessingResult>>();

/**
 * Process message for links and provide context if they've been shared before
 */
export async function processMessageLinks(
  message: LinkMessage,
  storage: KVStore,
  logger: Logger,
  options: LinkProcessingOptions = {},
): Promise<LinkProcessingResult> {
  const processingKey = `${message.channel}\0${message.ts}`;
  const activeProcessing = activeMessageProcessing.get(processingKey);
  if (activeProcessing) {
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
  message: LinkMessage,
  storage: KVStore,
  logger: Logger,
  options: LinkProcessingOptions,
): Promise<LinkProcessingResult> {
  const linksFound = extractLinks(message.text);
  if (!linksFound.length) return { linksFound };

  // Slack can display the same URL several ways. Only write each KV key once.
  const uniqueLinks = new Map(linksFound.map((url) => [normalizeUrl(url), url]));
  const responses = await Promise.all(
    [...uniqueLinks].map(async ([normalizedUrl, url]) => {
      const needsContext =
        !options.suppressContextResponse &&
        !ALLOWLISTED_HOSTS.some((host) => normalizedUrl.startsWith(host));

      // History is optional. Without the message's own state we can't safely write or reply.
      const [processed, history] = await Promise.allSettled([
        hasProcessedLinkShare(normalizedUrl, message.channel, message.ts, storage),
        needsContext ? getLinkData(normalizedUrl, storage) : null,
      ]);
      if (processed.status === 'rejected') {
        logger.error(
          'Failed to check link share',
          processed.reason instanceof Error ? processed.reason : undefined,
        );
        return;
      }
      if (processed.value) return;

      try {
        await storeLink(
          normalizedUrl,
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
      } catch (error) {
        logger.error('Failed to store link', error instanceof Error ? error : undefined);
      }
      if (history.status === 'rejected') {
        logger.error(
          'Failed to read link history',
          history.reason instanceof Error ? history.reason : undefined,
        );
        return;
      }
      return history.value ? formatLinkContext(message, history.value) : undefined;
    }),
  );

  const context = new Set(responses.filter((response) => response !== undefined));
  logger.debug('Link processing complete', {
    foundLinks: linksFound.length,
    contextResponses: context.size,
  });
  return { linksFound, response: [...context].join('\n') || undefined };
}

function formatLinkContext(message: LinkMessage, previous: LinkData): string | undefined {
  const { channelId, messageId, thread_ts, userId } = previous;
  const sameChannel = channelId === message.channel;
  if (sameChannel && messageId === message.ts) return;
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

function extractLinks(text: string): string[] {
  const links = new Set<string>();
  for (const [, url] of stripSlackCode(text).matchAll(SLACK_FORMATTED_URL_REGEX)) {
    if (url && !url.startsWith('@') && !url.startsWith('#') && isIntentionalLink(url)) {
      links.add(url);
    }
  }
  return [...links];
}

function isIntentionalLink(url: string): boolean {
  if (isBareDomainUrl(url)) return false;

  const [domain = '', ...path] = url.split('/');
  if (path.some((part) => part.trim())) return true;
  if (url.includes('?') && url.includes('=')) return true;
  if (url.split('#')[1]) return true;

  const parts = domain.split('.');
  return (parts.length > 2 && parts[0]?.toLowerCase() !== 'www') || /:\d+$/.test(domain);
}

export async function processMessageDeletion(
  message: Pick<LinkMessage, 'channel' | 'text' | 'ts'>,
  storage: KVStore,
  logger: Logger,
): Promise<void> {
  const urls = new Set(extractLinks(message.text).map(normalizeUrl));
  await Promise.all(
    [...urls].map(async (url) => {
      try {
        await recordLinkDeletion(url, message.channel, message.ts, storage);
      } catch (error) {
        logger.error('Failed to record link deletion', error instanceof Error ? error : undefined);
      }
    }),
  );
}
