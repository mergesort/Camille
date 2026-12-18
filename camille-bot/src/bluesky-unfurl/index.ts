/**
 * Bluesky Unfurl Module
 *
 * Handles unfurling Bluesky post links in Slack
 */

export { isBlueskyUrl, fetchBlueskyPost, extractQuote } from './bluesky';
export type { ExtractedQuote } from './bluesky';
export { formatUnfurl, type SlackUnfurlAttachment } from './unfurl';
