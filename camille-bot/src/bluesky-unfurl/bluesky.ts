import type { Logger } from '../shared/logging/logger';
import { isRecord } from '../shared/validation';
import { readPost, type BlueskyPost } from './post';

const BSKY_PUBLIC_API = 'https://public.api.bsky.app/xrpc';

interface PostReference {
  handle: string;
  rkey: string;
}

export function parseBlueskyUrl(url: string): PostReference | undefined {
  const match = /^https?:\/\/bsky\.app\/profile\/([^/?#]+)\/post\/([^/?#]+)/.exec(url);
  if (match?.[1] && match[2]) return { handle: match[1], rkey: match[2] };
  return undefined;
}

async function resolveHandle(handle: string): Promise<string | undefined> {
  if (handle.startsWith('did:')) return handle;
  const response = await fetch(
    `${BSKY_PUBLIC_API}/com.atproto.identity.resolveHandle?handle=${encodeURIComponent(handle)}`,
  );
  if (!response.ok) return;
  const data = await response.json<unknown>();
  if (isRecord(data) && typeof data['did'] === 'string' && data['did'].startsWith('did:'))
    return data['did'];
  return undefined;
}

export async function fetchBlueskyPost(
  { handle, rkey }: PostReference,
  logger: Logger,
): Promise<BlueskyPost | undefined> {
  logger.debug('Fetching Bluesky post');
  const did = await resolveHandle(handle);
  if (!did) {
    logger.warn('Failed to resolve Bluesky handle');
    return;
  }
  const atUri = `at://${did}/app.bsky.feed.post/${rkey}`;
  const response = await fetch(
    `${BSKY_PUBLIC_API}/app.bsky.feed.getPostThread?uri=${encodeURIComponent(atUri)}&depth=0`,
  );
  if (!response.ok) {
    logger.warn('Failed to fetch Bluesky post', { status: response.status });
    return;
  }
  const data = await response.json<unknown>();
  if (!isRecord(data) || !isRecord(data['thread'])) return;
  const post = readPost(data['thread']['post']);
  if (post)
    logger.debug('Successfully fetched Bluesky post', {
      mediaType: post.media.type,
      hasQuote: !!post.quote,
    });
  return post;
}
