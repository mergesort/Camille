import * as v from 'valibot';
import { isRecord } from '../shared/validation';

type Media =
  | { type: 'none' }
  | { type: 'images'; images: string[] }
  | { type: 'video'; thumbnailUrl: string | undefined }
  | { type: 'external'; uri: string; title: string; thumb: string | undefined };

function optionalString(value: unknown) {
  return typeof value === 'string' ? value : undefined;
}

const optionalText = v.fallback(v.optional(v.string()), undefined);
const authorSchema = v.object({
  handle: v.pipe(v.string(), v.nonEmpty()),
  displayName: optionalText,
  avatar: optionalText,
});
const postSchema = v.object({
  author: authorSchema,
  record: v.object({
    text: v.string(),
    createdAt: v.pipe(
      v.string(),
      v.check((value) => Number.isFinite(Date.parse(value))),
    ),
  }),
  embed: v.optional(v.unknown()),
});
const quoteSchema = v.object({
  $type: v.literal('app.bsky.embed.record#view'),
  record: v.object({
    $type: v.literal('app.bsky.embed.record#viewRecord'),
    author: authorSchema,
    value: v.object({ text: v.string() }),
    embeds: v.optional(v.unknown()),
  }),
});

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
  const result = v.safeParse(quoteSchema, embed);
  if (!result.success) return;
  const { author, value, embeds } = result.output.record;
  return {
    author,
    text: value.text,
    media: readMedia(Array.isArray(embeds) ? embeds[0] : undefined),
  };
}

export function readPost(post: unknown) {
  const result = v.safeParse(postSchema, post);
  if (!result.success) return;
  const { author, record, embed } = result.output;
  const { text, createdAt } = record;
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
