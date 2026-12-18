/**
 * Auto-Responder Implementation
 *
 * Suggests inclusive language and removes tracking parameters from shared links.
 */

import type { Logger } from '../shared/logging/logger';
import type { Config } from '../shared/config/config';
import { cleanSharedLinks } from './clean-links';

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

/**
 * Result from processing a message for auto-response
 */
export interface AutoResponderResult {
  // Whether this message should receive an auto-response
  shouldRespond: boolean;

  // The response message to send back (if any)
  response: string | null;
}

/**
 * Combine all suggestions for a message in one thread reply.
 */
export async function processMessageForAutoResponse(
  messageText: string,
  userId: string,
  logger: Logger,
  _config: Config,
): Promise<AutoResponderResult> {
  try {
    logger.debug('Processing message for auto-response', {
      textPreview: messageText.substring(0, 50),
      userId,
    });

    const responses: string[] = [];
    if (TRIGGER_PATTERNS.some((pattern) => pattern.test(messageText))) {
      logger.info('Detected inclusive language trigger in message', { userId });
      responses.push(INCLUSIVE_LANGUAGE_MESSAGE);
    }

    const links = cleanSharedLinks(messageText);
    if (links.length > 0) {
      const targets = links.map((link) => `<${link.replace(/&/g, '&amp;')}>`);
      responses.push(`I removed the known tracking parameters.\n${targets.join('\n')}`);
    }

    return {
      shouldRespond: responses.length > 0,
      response: responses.join('\n\n') || null,
    };
  } catch (error) {
    logger.error(
      'Error processing message for auto-response',
      error instanceof Error ? error : new Error(String(error)),
    );

    // Return default result on error
    return {
      shouldRespond: false,
      response: null,
    };
  }
}
