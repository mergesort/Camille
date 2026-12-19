/**
 * Link Tracking Storage
 *
 * Handles persistence of link data with automatic expiration
 */

import { createHash } from 'node:crypto';
import { parseHistoryUrl } from './extract-links';
import type { KVStore } from '../shared/storage/kv-store';

export const LINK_KEY_PREFIX = 'link:';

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

const DELETION_PREFIX = LINK_KEY_PREFIX + 'deleted:';
// Honor per-URL markers written by earlier Workers until they expire.
const DELETION_SUFFIX = ':0-deleted';
const SHARE_SUFFIX = ':1-share';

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

export async function hasProcessedLinkShare(
  url: string,
  channelId: string,
  messageId: string,
  storage: KVStore,
): Promise<boolean> {
  const normalizedUrl = normalizeUrl(url);
  const [share, oldDeletion, deletion] = await Promise.all([
    storage.get<LinkData>(linkEntryKey(normalizedUrl, channelId, messageId, SHARE_SUFFIX)),
    storage.get<boolean>(linkEntryKey(normalizedUrl, channelId, messageId, DELETION_SUFFIX)),
    storage.get<boolean>(deletionKey(channelId, messageId)),
  ]);
  return share !== null || oldDeletion !== null || deletion !== null;
}

export async function recordLinkDeletion(
  channelId: string,
  messageId: string,
  storage: KVStore,
): Promise<void> {
  await storage.set(deletionKey(channelId, messageId), true, {
    expirationTtl: ONE_WEEK_IN_SECONDS,
  });
}

// The key order puts the earliest message first and its deletion marker before its share.
export async function getLinkData(
  url: string,
  storage: KVStore,
  context?: {
    current: { channel: string; ts: string; thread_ts?: string };
    accept: (share: LinkData) => Promise<boolean>;
  },
): Promise<LinkData | null> {
  const normalizedUrl = normalizeUrl(url);
  const prefix = linkEntryPrefix(normalizedUrl);
  const current = context?.current;
  const currentKey =
    current && linkEntryKey(normalizedUrl, current.channel, current.ts, SHARE_SUFFIX);
  const deletedEntries = new Set<string>();
  let cursor: string | undefined;

  do {
    const page = await storage.list({
      prefix,
      limit: LINK_ENTRY_PAGE_SIZE,
      ...(cursor ? { cursor } : {}),
    });

    for (const key of page.keys) {
      if (key.endsWith(DELETION_SUFFIX)) {
        deletedEntries.add(key.slice(0, -DELETION_SUFFIX.length));
        continue;
      }

      if (key === currentKey || !key.endsWith(SHARE_SUFFIX)) continue;
      if (deletedEntries.has(key.slice(0, -SHARE_SUFFIX.length))) continue;
      const share = await storage.get<LinkData>(key);
      if (typeof share?.channelId !== 'string' || typeof share.messageId !== 'string') continue;
      if (
        current &&
        share.channelId === current.channel &&
        (share.thread_ts ?? share.messageId) === (current.thread_ts ?? current.ts)
      )
        continue;
      // Older hashes could group unrelated search terms or playback times.
      if (typeof share.url !== 'string' || normalizeUrl(share.url) !== normalizedUrl) continue;
      if (await storage.get<boolean>(deletionKey(share.channelId, share.messageId))) continue;
      if (!context || (await context.accept(share))) return share;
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
  return `${LINK_KEY_PREFIX}${urlHash}:`;
}

function messageIdentity(channelId: string, messageId: string) {
  return createHash('sha256')
    .update(channelId + '\0' + messageId)
    .digest('hex');
}

function deletionKey(channelId: string, messageId: string) {
  return DELETION_PREFIX + messageIdentity(channelId, messageId);
}

function linkEntryKey(
  normalizedUrl: string,
  channelId: string,
  messageId: string,
  suffix: typeof DELETION_SUFFIX | typeof SHARE_SUFFIX,
): string {
  const messageHash = messageIdentity(channelId, messageId);
  return `${linkEntryPrefix(normalizedUrl)}${sortableMessageId(messageId)}:${messageHash}${suffix}`;
}

function sortableMessageId(messageId: string): string {
  const match = /^(\d+)\.(\d+)$/.exec(messageId);
  if (!match?.[1] || !match[2]) {
    return `~${createHash('sha256').update(messageId).digest('hex')}`;
  }

  return `${match[1].padStart(20, '0')}.${match[2].padEnd(20, '0')}`;
}

/**
 * Normalize URL by removing tracking parameters and standardizing formats
 */
export function normalizeUrl(url: string): string {
  const target = url.replace(/[<>]/g, '').trim().split('|', 1)[0] ?? '';
  const parsedUrl = parseHistoryUrl(target);
  if (!parsedUrl) return target.replace(/[.,;:!?]$/, '');

  // A homepage anchor can be the entire destination. Keep ignoring fragments on article links.
  const host = parsedUrl.host.replace(/^www\./, '');
  if (parsedUrl.pathname === '/' && !parsedUrl.search) return host + parsedUrl.hash;
  return host + (parsedUrl.pathname === '/' ? '' : parsedUrl.pathname) + parsedUrl.search;
}
