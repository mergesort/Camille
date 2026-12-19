/**
 * Help Command
 *
 * Provides documentation for available bot commands
 */

import type { Logger } from '../shared/logging/logger';
import type { Config } from '../shared/config/config';
import { matchesBotMention, USER_MENTION } from '../shared/slack/text';

const HELP = new RegExp(String.raw`^${USER_MENTION.source}\s+help$`, 'i');

/**
 * Process a message for help command
 */
export function processHelpCommand(
  message: string,
  logger: Logger,
  config: Config,
): string | undefined {
  logger.debug('Checking for help command');

  if (!config.slackBotId) {
    logger.warn('No bot ID provided, using generic help command regex');
  }

  // Check if this is a help command directed at our bot
  if (!matchesBotMention(HELP.exec(message)?.[1], config.slackBotId)) {
    return;
  }

  logger.info('Help command detected');

  // Return the help message
  return formatHelpMessage(config);
}

function formatHelpMessage({ features, lostHoursChannelId }: Config): string {
  const sections = ['*Available Commands*'];
  if (features.karma)
    sections.push(`*Karma System*
• \`@username++\` - Give 1 karma point to a user
• \`@username+++\` - Give 2 karma points to a user (each extra + adds 1 more point, up to 10)
• \`@username--\` - Remove 1 karma point from a user
• \`@username---\` - Remove 2 karma points from a user (each extra - removes 1 more point, up to 10)
• \`@username+= N\` - Give N karma points to a user (max 10)
• \`@username-= N\` - Remove N karma points from a user (max 10)
• \`@camille karma @username\` - Check a user's karma points
• \`@camille leaderboard\` - View the karma leaderboard`);
  const responses = [];
  if (features.greetings)
    responses.push(
      `• When you say "hello" or similar greetings to @camille, she'll respond with a friendly greeting and wave`,
    );
  if (features.inclusiveLanguage)
    responses.push(
      `• When someone uses "hey guys" or similar phrases, Camille will kindly suggest more inclusive alternatives`,
    );
  if (features.cleanLinks)
    responses.push(
      `• Camille replies in the thread with clean links when she finds tracking parameters on X, Instagram, and other supported services`,
    );
  if (responses.length) sections.push(['*Autoresponders*', ...responses].join('\n'));
  if (features.lostHours && lostHoursChannelId)
    sections.push(`*Lost Hours Tracking*
• \`#lost-hours +N\` - Add N hours to the lost hours counter
• \`#lost-hours -N\` - Subtract N hours from the counter
• \`#lost-hours += N\` or \`#lost-hours -= N\` - Alternative syntax
• Use a positive number up to 1000, such as 0.5 or 1,000.
• Works from any channel in the workspace`);
  sections.push(`*Help*
• \`@camille help\` - Show this help message`);
  if (features.karma)
    sections.push(`*Tips*
• You cannot give karma to yourself
• You can only apply one karma operation per user in a message
• Multiple karma modification operations in one message are supported (for different users)
• If you want to give karma privately, you can run Camille's commands in your DM with Camille`);
  return sections.join('\n\n');
}
