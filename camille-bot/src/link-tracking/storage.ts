/**
 * Link Tracking Storage
 *
 * Handles persistence of link data with automatic expiration
 */

import { createHash } from 'node:crypto';
import type { KVStore } from '../shared/storage/kv-store';

// Existing single-record keys remain readable during the additive schema transition.
export const LINK_KEY_PREFIX = 'link:';
export const LINK_ENTRY_KEY_PREFIX = 'link-entry:';

// Interface for link data
export interface LinkData {
  url: string;
  channelId: string;
  messageId: string;
  userId: string;
  timestamp: string; // ISO date string
  thread_ts?: string | undefined; // Parent thread timestamp if message is in a thread
}

const ONE_WEEK_IN_SECONDS = 7 * 24 * 60 * 60;
const MIN_KV_EXPIRATION_SECONDS = 60;
const LINK_ENTRY_PAGE_SIZE = 1000;
const MAX_KV_KEY_BYTES = 512;

const DELETION_SUFFIX = ':0-deleted';
const SHARE_SUFFIX = ':1-share';

// Long URLs could never have been stored under their full legacy key.
function legacyKeyFor(normalizedUrl: string) {
  const key = LINK_KEY_PREFIX + normalizedUrl;
  return new TextEncoder().encode(key).length <= MAX_KV_KEY_BYTES ? key : null;
}

/**
 * Store one immutable record per Slack message. Retries reuse the same key, while
 * simultaneous shares use different keys and cannot overwrite one another.
 */
export async function storeLink(url: string, data: LinkData, storage: KVStore): Promise<boolean> {
  // A late write must expire before the marker recorded when the message was deleted.
  const postedAt = Math.floor(Number(data.messageId));
  const now = Math.floor(Date.now() / 1000);
  const expiration = postedAt + ONE_WEEK_IN_SECONDS;
  if (
    !Number.isFinite(postedAt) ||
    postedAt > now ||
    expiration <= now + MIN_KV_EXPIRATION_SECONDS
  ) {
    return false;
  }

  await storage.set(
    linkEntryKey(normalizeUrl(url), data.channelId, data.messageId, SHARE_SUFFIX),
    data,
    { expiration },
  );
  return true;
}

/**
 * Return the deterministic earliest share, including a legacy record when one exists.
 */
export async function getLinkData(url: string, storage: KVStore): Promise<LinkData | null> {
  const normalizedUrl = normalizeUrl(url);
  const [legacyLink, immutableLink] = await Promise.all([
    getActiveLegacyLink(normalizedUrl, storage),
    getEarliestActiveLink(normalizedUrl, storage),
  ]);

  if (!legacyLink) {
    return immutableLink;
  }
  if (!immutableLink) {
    return legacyLink;
  }

  return compareLinks(legacyLink, immutableLink) <= 0 ? legacyLink : immutableLink;
}

export async function hasProcessedLinkShare(
  url: string,
  channelId: string,
  messageId: string,
  storage: KVStore,
): Promise<boolean> {
  const normalizedUrl = normalizeUrl(url);
  const [share, deletion] = await Promise.all([
    storage.get<LinkData>(linkEntryKey(normalizedUrl, channelId, messageId, SHARE_SUFFIX)),
    storage.get<boolean>(linkEntryKey(normalizedUrl, channelId, messageId, DELETION_SUFFIX)),
  ]);
  return share !== null || deletion !== null;
}

export async function recordLinkDeletion(
  url: string,
  channelId: string,
  messageId: string,
  storage: KVStore,
): Promise<void> {
  const normalizedUrl = normalizeUrl(url);
  await storage.set(linkEntryKey(normalizedUrl, channelId, messageId, DELETION_SUFFIX), true, {
    expirationTtl: ONE_WEEK_IN_SECONDS,
  });

  // Record the marker even if reading or removing a legacy record fails.
  const legacyKey = legacyKeyFor(normalizedUrl);
  if (!legacyKey) return;
  const legacyLink = await storage.get<LinkData>(legacyKey);
  if (legacyLink?.channelId === channelId && legacyLink.messageId === messageId) {
    await storage.delete(legacyKey);
  }
}

async function getActiveLegacyLink(
  normalizedUrl: string,
  storage: KVStore,
): Promise<LinkData | null> {
  const legacyKey = legacyKeyFor(normalizedUrl);
  if (!legacyKey) return null;
  const legacyLink = await storage.get<LinkData>(legacyKey);
  if (!legacyLink) {
    return null;
  }

  const deletion = await storage.get<boolean>(
    linkEntryKey(normalizedUrl, legacyLink.channelId, legacyLink.messageId, DELETION_SUFFIX),
  );
  return deletion === null ? legacyLink : null;
}

async function getEarliestActiveLink(
  normalizedUrl: string,
  storage: KVStore,
): Promise<LinkData | null> {
  const deletedEntries = new Set<string>();
  let cursor: string | undefined;

  do {
    const page = await storage.list({
      prefix: linkEntryPrefix(normalizedUrl),
      limit: LINK_ENTRY_PAGE_SIZE,
      ...(cursor ? { cursor } : {}),
    });

    for (const key of page.keys) {
      if (key.endsWith(DELETION_SUFFIX)) {
        deletedEntries.add(key.slice(0, -DELETION_SUFFIX.length));
        continue;
      }

      if (key.endsWith(SHARE_SUFFIX)) {
        const entry = key.slice(0, -SHARE_SUFFIX.length);
        if (!deletedEntries.has(entry)) {
          const share = await storage.get<LinkData>(key);
          if (share) return share;
        }
      }
    }

    if (page.listComplete || !page.cursor) {
      return null;
    }
    cursor = page.cursor;
  } while (cursor);

  return null;
}

function linkEntryPrefix(normalizedUrl: string): string {
  const urlHash = createHash('sha256').update(normalizedUrl).digest('hex');
  return `${LINK_ENTRY_KEY_PREFIX}${urlHash}:`;
}

function linkEntryKey(
  normalizedUrl: string,
  channelId: string,
  messageId: string,
  suffix: typeof DELETION_SUFFIX | typeof SHARE_SUFFIX,
): string {
  const messageHash = createHash('sha256').update(`${channelId}\0${messageId}`).digest('hex');
  return `${linkEntryPrefix(normalizedUrl)}${sortableMessageId(messageId)}:${messageHash}${suffix}`;
}

function sortableMessageId(messageId: string): string {
  const match = /^(\d+)\.(\d+)$/.exec(messageId);
  if (!match?.[1] || !match[2]) {
    return `~${createHash('sha256').update(messageId).digest('hex')}`;
  }

  return `${match[1].padStart(20, '0')}.${match[2].padEnd(20, '0')}`;
}

function compareLinks(first: LinkData, second: LinkData): number {
  const messageOrder = sortableMessageId(first.messageId).localeCompare(
    sortableMessageId(second.messageId),
  );
  if (messageOrder !== 0) {
    return messageOrder;
  }

  return `${first.channelId}:${first.userId}`.localeCompare(`${second.channelId}:${second.userId}`);
}

/**
 * Normalize URL by removing tracking parameters and standardizing formats
 */
export function normalizeUrl(url: string): string {
  // First, clean any potential Slack formatting from URLs
  url = url.replace(/[<>]/g, '').trim();

  // Handle URLs with pipe format from Slack (e.g., http://example.com|example.com)
  if (url.includes('|')) {
    url = url.slice(0, url.indexOf('|'));
  }

  // Add protocol if not present for parsing purposes
  let parsableUrl = url;
  if (!parsableUrl.startsWith('http://') && !parsableUrl.startsWith('https://')) {
    parsableUrl = 'https://' + parsableUrl;
  }

  try {
    const parsedUrl = new URL(parsableUrl);

    // Always set protocol to https for consistent normalization
    parsedUrl.protocol = 'https:';

    // Remove tracking parameters
    const paramsToRemove = [
      'utm_source',
      'utm_medium',
      'utm_campaign',
      'utm_term',
      'utm_content',
      'utm_id',
      's',
      't',
    ];

    const params = parsedUrl.searchParams;
    paramsToRemove.forEach((param) => {
      if (params.has(param)) {
        params.delete(param);
      }
    });

    // Normalize hostname (remove 'www.' prefix if present)
    let hostname = parsedUrl.hostname;
    if (hostname.startsWith('www.')) {
      hostname = hostname.substring(4);
    }

    // Normalize path
    let pathname = parsedUrl.pathname;

    // Handle trailing slashes - for bare domains, we want to remove them
    if (pathname === '/') {
      pathname = '';
    }

    // For storage key purposes, construct a URL without protocol
    const pathAndParams = pathname + (parsedUrl.search || '');
    const normalizedUrl = hostname + pathAndParams;

    return normalizedUrl;
  } catch {
    // If URL parsing fails, try to clean it as best we can
    // Remove any trailing punctuation that might have been captured
    return url.replace(/[.,;:!?]$/, '');
  }
}
