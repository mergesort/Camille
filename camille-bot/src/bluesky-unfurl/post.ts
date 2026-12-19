import { isRecord } from '../shared/validation';

type Media =
  | { type: 'none' }
  | { type: 'images'; images: string[] }
  | { type: 'video'; thumbnailUrl: string | undefined }
  | { type: 'external'; uri: string; title: string; thumb: string | undefined };

function optionalString(value: unknown) {
  return typeof value === 'string' ? value : undefined;
}

function readAuthor(value: unknown) {
  if (!isRecord(value) || typeof value['handle'] !== 'string' || !value['handle']) return;
  return {
    handle: value['handle'],
    displayName: optionalString(value['displayName']),
    avatar: optionalString(value['avatar']),
  };
}

function readMedia(value: unknown): Media {
  const embed =
    isRecord(value) && value['$type'] === 'app.bsky.embed.recordWithMedia#view'
      ? value['media']
      : value;
  if (!isRecord(embed)) return { type: 'none' };
  switch (embed['$type']) {
    case 'app.bsky.embed.images#view': {
      const images = embed['images'];
      if (!Array.isArray(images)) break;
      const thumbs: string[] = [];
      for (const image of images) {
        if (isRecord(image) && typeof image['thumb'] === 'string' && image['thumb'])
          thumbs.push(image['thumb']);
      }
      if (thumbs.length) return { type: 'images', images: thumbs };
      break;
    }
    case 'app.bsky.embed.video#view':
      return { type: 'video', thumbnailUrl: optionalString(embed['thumbnail']) };
    case 'app.bsky.embed.external#view': {
      const link = embed['external'];
      if (isRecord(link) && typeof link['uri'] === 'string' && typeof link['title'] === 'string')
        return {
          type: 'external',
          uri: link['uri'],
          title: link['title'],
          thumb: optionalString(link['thumb']),
        };
      break;
    }
  }
  return { type: 'none' };
}

function readQuote(embed: unknown) {
  if (!isRecord(embed) || embed['$type'] !== 'app.bsky.embed.record#view') return;
  const record = embed['record'];
  if (!isRecord(record) || record['$type'] !== 'app.bsky.embed.record#viewRecord') return;
  const author = readAuthor(record['author']);
  const value = record['value'];
  if (!author || !isRecord(value) || typeof value['text'] !== 'string') return;
  const embeds = record['embeds'];
  return {
    author,
    text: value['text'],
    media: readMedia(Array.isArray(embeds) ? embeds[0] : undefined),
  };
}

export function readPost(post: unknown) {
  if (!isRecord(post)) return;
  const author = readAuthor(post['author']);
  const record = post['record'];
  if (!author || !isRecord(record)) return;
  const { text, createdAt } = record;
  if (
    typeof text !== 'string' ||
    typeof createdAt !== 'string' ||
    !Number.isFinite(Date.parse(createdAt))
  )
    return;
  const embed = post['embed'];
  const combined = isRecord(embed) && embed['$type'] === 'app.bsky.embed.recordWithMedia#view';
  return {
    author,
    text,
    createdAt,
    media: readMedia(embed),
    quote: readQuote(combined ? embed['record'] : embed),
  };
}

export type BlueskyPost = NonNullable<ReturnType<typeof readPost>>;
