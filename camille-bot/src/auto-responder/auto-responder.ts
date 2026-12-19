/**
 * Auto-Responder Implementation
 *
 * Combines inclusive language guidance and clean links in a single reply.
 */

import type { Features } from '../shared/config/config';
import { stripSlackCode } from '../shared/slack/text';
import { cleanSharedLinks } from './clean-links';
import type { Logger } from '../shared/logging/logger';

// Define trigger phrases to detect
const TRIGGER_PATTERNS = [
  /\bhello\s+guys\b/i,
  /\bhey\s+guys\b/i,
  /\byou\s+guys\b/i,
  /\bthanks\s+guys\b/i,
  /\bhi\s+guys\b/i,
  /\bthank\s+you\s+guys\b/i,
];

// The response message to send
const INCLUSIVE_LANGUAGE_MESSAGE =
  "To promote inclusivity we ask people to use an alternative to guys such as y'all or folks. We all make mistakes so don't overthink it, you can learn more about <https://iosfolks.com/hey-guys|this message> or <https://iosfolks.com/camille|Camille> in our Community Guide.";

export function processMessageForAutoResponse(
  messageText: string,
  userId: string,
  logger: Logger,
  features: Features,
) {
  logger.debug('Processing message for auto-response', { userId });

  const responses: string[] = [];
  const prose = stripSlackCode(messageText, '…');
  if (features.inclusiveLanguage && TRIGGER_PATTERNS.some((pattern) => pattern.test(prose))) {
    logger.info('Detected inclusive language trigger in message', { userId });
    responses.push(INCLUSIVE_LANGUAGE_MESSAGE);
  }

  const links = features.cleanLinks ? cleanSharedLinks(messageText) : [];
  if (links.length > 0) {
    const heading =
      links.length === 1
        ? "Here's a link with tracking parameters removed."
        : 'Here are the links with tracking parameters removed.';
    const targets = links.map((link) => `<${link.replace(/&/g, '&amp;')}>`);
    responses.push(`${heading}\n${targets.join('\n')}`);
  }

  return responses.join('\n\n') || undefined;
}
