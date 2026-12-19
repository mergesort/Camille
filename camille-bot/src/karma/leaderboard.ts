import { getSlackUserName } from '../shared/slack/messaging';
import type { Logger } from '../shared/logging/logger';
import type { KVStore } from '../shared/storage/kv-store';
import type { KarmaData } from './storage';
import { getKarmaLeaderboard } from './storage';

/**
 * Handle a request for the karma leaderboard
 */
export async function handleLeaderboardRequest(
  storage: KVStore,
  logger: Logger,
  slackApiToken?: string,
): Promise<{ response: string }> {
  logger.debug('Handling leaderboard request');

  try {
    const leaderboardData = await getKarmaLeaderboard(storage);

    if (leaderboardData.length === 0) {
      return { response: 'The karma leaderboard is currently empty!' };
    }

    const formattedMessage = await formatLeaderboardMessage(leaderboardData, logger, slackApiToken);

    return { response: formattedMessage };
  } catch (error) {
    logger.error(
      'Error handling leaderboard request',
      error instanceof Error ? error : new Error(String(error)),
    );
    return { response: 'Sorry, there was an error retrieving the karma leaderboard.' };
  }
}

/**
 * Format the leaderboard data into a message
 */
async function formatLeaderboardMessage(
  leaderboardData: Array<{ userId: string; karma: KarmaData }>,
  logger: Logger,
  slackApiToken?: string,
): Promise<string> {
  const userInfoPromises = leaderboardData.map(async (entry) => {
    try {
      const name = slackApiToken ? await getSlackUserName(entry.userId, slackApiToken) : null;
      return {
        ...entry,
        displayName: name || `<@${entry.userId}>`,
      };
    } catch (error) {
      logger.error(
        'Error fetching user info',
        error instanceof Error ? error : new Error(String(error)),
        { userId: entry.userId },
      );
      return {
        ...entry,
        displayName: `<@${entry.userId}>`,
      };
    }
  });

  const usersWithNames = await Promise.all(userInfoPromises);

  let message = '*:trophy: Karma Leaderboard :trophy:*\n\n';

  usersWithNames.forEach((user, index) => {
    let prefix = `${index + 1}. `;

    if (index === 0) prefix = ':first_place_medal: ';
    else if (index === 1) prefix = ':second_place_medal: ';
    else if (index === 2) prefix = ':third_place_medal: ';

    message += `${prefix}*${user.displayName}* - ${user.karma.points} point${user.karma.points !== 1 ? 's' : ''}\n`;
  });

  return message;
}
