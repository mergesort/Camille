import { matchesBotMention, USER_MENTION } from '../shared/slack/text';
import type { Logger } from '../shared/logging/logger';
import type { Config } from '../shared/config/config';

const GREETING = /\b(hello|hi|hey|howdy|gday|g'day|greetings|hola|bonjour|sup|yo|heya)\b/i;
const GREETING_RESPONSES = ['heya', 'hey', 'hi', 'hello', 'gday', 'howdy'];

export function processGreeting(
  messageText: string,
  userId: string,
  logger: Logger,
  config: Config,
) {
  logger.debug('Processing message for greetings', { userId });
  if (
    !config.slackBotId ||
    !GREETING.test(messageText) ||
    ![...messageText.matchAll(USER_MENTION)].some((mention) =>
      matchesBotMention(mention[1], config.slackBotId),
    )
  )
    return;
  logger.info('Detected greeting to bot', { userId });
  const greeting = GREETING_RESPONSES[Math.floor(Math.random() * GREETING_RESPONSES.length)];
  return `${greeting} back at you <@${userId}>`;
}
