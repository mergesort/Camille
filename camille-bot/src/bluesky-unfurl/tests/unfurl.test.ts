import { expect, test } from 'vitest';
import { readPost } from '../post';
import { formatUnfurl } from '../unfurl';

const url = 'https://bsky.app/profile/example.org/post/abc';
const post = {
  author: { handle: 'example.org', displayName: 'Alex' },
  record: { text: 'Hi', createdAt: '2026-01-01T00:00:00Z' },
};
const images = {
  $type: 'app.bsky.embed.images#view',
  images: [{ thumb: 'first' }, { thumb: 'second' }],
};
const video = { $type: 'app.bsky.embed.video#view', thumbnail: 'poster' };
const quote = {
  $type: 'app.bsky.embed.record#view',
  record: {
    $type: 'app.bsky.embed.record#viewRecord',
    author: { handle: 'quoted.org' },
    value: { text: 'One\nTwo' },
    embeds: [video],
  },
};
const quoted = 'Hi\n\n*Quoting quoted.org* (@quoted.org)\n> One\n> Two\n\n';

test.each([
  {
    kind: 'gallery',
    embed: images,
    image: 'first',
    text: `Hi\n\n:camera: <${url}|This post contains 2 images>`,
  },
  {
    kind: 'video',
    embed: video,
    image: 'poster',
    text: `Hi\n\n:movie_camera: <${url}|This post contains a video>`,
  },
  {
    kind: 'link',
    embed: {
      $type: 'app.bsky.embed.external#view',
      external: { uri: 'https://example.org/news', title: 'News', thumb: 'article' },
    },
    image: 'article',
    text: `Hi\n\n:link: <https://example.org/news|News>\n\n<${url}|View on Bluesky>`,
  },
  {
    kind: 'quoted video',
    embed: quote,
    image: 'poster',
    text: `${quoted}:movie_camera: <${url}|Quoted post contains a video>`,
  },
  {
    kind: 'gallery with quote',
    embed: { $type: 'app.bsky.embed.recordWithMedia#view', record: quote, media: images },
    image: 'first',
    text: `${quoted}:camera: <${url}|This post contains 2 images>`,
  },
])('formats a $kind with a single link back to the post', ({ embed, image, text }) => {
  const parsed = readPost({ ...post, embed });
  if (!parsed) throw new Error('Valid post was rejected');
  expect(formatUnfurl(parsed, url)).toMatchObject({
    text,
    author_name: 'Alex (@example.org)',
    author_link: url,
    image_url: image,
    ts: 1767225600,
  });
});
