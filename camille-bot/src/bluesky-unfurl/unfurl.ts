import type { UnfurlAttachment } from '../shared/slack/messaging';
import type { BlueskyPost } from './post';

const BLUESKY_BLUE = '#0085ff';
const BLUESKY_LOGO = 'https://bsky.app/static/apple-touch-icon.png';

function formatQuoteText(quote: NonNullable<BlueskyPost['quote']>): string {
  const authorName = quote.author.displayName || quote.author.handle;

  let result = `*Quoting ${authorName}* (@${quote.author.handle})`;

  if (quote.text) {
    const blockquoted = quote.text
      .split('\n')
      .map((line) => `> ${line}`)
      .join('\n');
    result += `\n${blockquoted}`;
  }

  return result;
}

export function formatUnfurl(post: BlueskyPost, postUrl: string): UnfurlAttachment {
  const { media, quote } = post;

  // Build the main text, appending quote if present
  let text = post.text;

  if (quote) {
    const quoteSection = formatQuoteText(quote);
    text = text ? `${text}\n\n${quoteSection}` : quoteSection;
  }

  const authorName = post.author.displayName || post.author.handle;
  const displayTitle = post.author.displayName
    ? `${authorName} (@${post.author.handle})`
    : `@${post.author.handle}`;

  const attachment: UnfurlAttachment = {
    color: BLUESKY_BLUE,
    author_name: displayTitle,
    author_link: postUrl,
    ...(post.author.avatar && { author_icon: post.author.avatar }),
    footer: 'Bluesky',
    footer_icon: BLUESKY_LOGO,
    ts: Math.floor(new Date(post.createdAt).getTime() / 1000),
  };

  // A media link already leads back to the post.
  let link = `<${postUrl}|View on Bluesky>`;
  switch (media.type) {
    case 'images':
      if (media.images[0]) attachment.image_url = media.images[0];
      if (media.images.length > 1)
        link = `:camera: <${postUrl}|This post contains ${media.images.length} images>`;
      break;
    case 'video':
      link = `:movie_camera: <${postUrl}|This post contains a video>`;
      if (media.thumbnailUrl) attachment.image_url = media.thumbnailUrl;
      break;
    case 'external':
      text = [text, `:link: <${media.uri}|${media.title}>`].filter(Boolean).join('\n\n');
      if (media.thumb) attachment.image_url = media.thumb;
      break;
    case 'none':
      if (quote?.media.type === 'images' && quote.media.images[0])
        attachment.image_url = quote.media.images[0];
      if (quote?.media.type === 'video') {
        link = `:movie_camera: <${postUrl}|Quoted post contains a video>`;
        if (quote.media.thumbnailUrl) attachment.image_url = quote.media.thumbnailUrl;
      }
  }
  attachment.text = text ? `${text}\n\n${link}` : link;
  return attachment;
}
