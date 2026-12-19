import type { Logger } from '../shared/logging/logger';
import { sendSlackUnfurl, type UnfurlAttachment } from '../shared/slack/messaging';
import { fetchBlueskyPost, parseBlueskyUrl } from './bluesky';
import { formatUnfurl } from './unfurl';

export async function unfurlBlueskyLinks({
  channel,
  ts,
  urls,
  token,
  logger,
}: {
  channel: string;
  ts: string;
  urls: string[];
  token: string;
  logger: Logger;
}) {
  const unfurls: Record<string, UnfurlAttachment> = {};
  await Promise.all(
    [...new Set(urls)].map(async (url) => {
      const parsed = parseBlueskyUrl(url);
      if (!parsed) return;
      try {
        const post = await fetchBlueskyPost(parsed, logger);
        if (post) unfurls[url] = formatUnfurl(post, url);
        else logger.warn('Bluesky post unavailable');
      } catch {
        logger.warn('Bluesky unfurl failed');
      }
    }),
  );
  const unfurlCount = Object.keys(unfurls).length;
  if (!unfurlCount) return;
  await sendSlackUnfurl({ channel, ts, unfurls, token });
  logger.info('Sent Bluesky unfurls', { unfurlCount });
}
