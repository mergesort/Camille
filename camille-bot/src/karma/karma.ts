import { getSlackUser } from '../shared/slack/messaging';
/**
 * Karma System
 *
 * Handles parsing and responding to karma operations in messages
 */

import type { Logger } from '../shared/logging/logger';
import type { KVStore } from '../shared/storage/kv-store';
import type { Config } from '../shared/config/config';
import type { KarmaData } from './storage';
import { updateUserKarma, getUserKarma, getKarmaLeaderboard } from './storage';
import {
  KARMA_INCREMENT_REGEX,
  KARMA_DECREMENT_REGEX,
  KARMA_ADD_REGEX,
  KARMA_SUBTRACT_REGEX,
  createKarmaQueryRegex,
  createLeaderboardRegex,
} from '../shared/regex/patterns';

// Configuration
// Maximum points that can be added/subtracted in a single operation
// For multiple + or - characters:
// ++ = 1 point, +++ = 2 points, ++++ = 3 points, etc.
// -- = -1 point, --- = -2 points, ---- = -3 points, etc.
const MAX_KARMA_CHANGE = 10;

// Interface for karma operation
interface KarmaOperation {
  targetUserId: string;
  change: number;
}

/**
 * Process a message for karma operations
 */
export async function processKarmaMessage(
  message: string,
  userId: string,
  storage: KVStore,
  logger: Logger,
  config?: Config,
): Promise<{
  response?: string;
  operations?: KarmaOperation[];
  selfKarmaAttempt?: boolean | undefined;
}> {
  logger.debug('Processing message for karma operations', {
    hasBotId: Boolean(config?.slackBotId),
    botId: config?.slackBotId || 'none',
  });

  const karmaQueryRegex = config ? createKarmaQueryRegex(config.slackBotId) : null;
  const leaderboardRegex = config ? createLeaderboardRegex(config.slackBotId) : null;

  // Check if this is a karma query directed at our bot
  const karmaQueryMatch = karmaQueryRegex?.exec(message);
  if (karmaQueryRegex && karmaQueryMatch?.[1]) {
    logger.debug('Karma query regex test result', {
      matches: true,
      regex: karmaQueryRegex.toString(),
    });

    const targetUserId = karmaQueryMatch[1];
    logger.debug('Karma query detected', {
      targetUserId,
    });
    return await handleKarmaQuery(targetUserId, storage, logger);
  } else {
    logger.debug('Message did not match karma query regex', {
      regex: karmaQueryRegex?.toString() || 'regex not initialized',
    });
  }

  // Check if this is a leaderboard request directed at our bot
  if (leaderboardRegex?.test(message)) {
    logger.debug('Leaderboard request detected', {
      regex: leaderboardRegex.toString(),
    });
    return await handleLeaderboardRequest(storage, logger, config?.slackApiToken);
  } else {
    logger.debug('Message did not match leaderboard regex', {
      regex: leaderboardRegex?.toString() || 'regex not initialized',
    });
  }

  // Check for self-karma attempts before finding other operations
  const selfKarmaAttempt = checkForSelfKarmaAttempt(message, userId);

  // Find all karma operations in the message
  const operations = extractKarmaOperations(message, userId);

  // If no operations, return early with self-karma flag if detected
  if (operations.length === 0) {
    return { selfKarmaAttempt: selfKarmaAttempt || undefined };
  }

  // Apply all operations
  const results = await applyKarmaOperations(operations, userId, storage, logger);

  // Prepare response
  return {
    response: formatKarmaResponse(results),
    operations,
    selfKarmaAttempt: selfKarmaAttempt || undefined,
  };
}

/**
 * Extract karma operations from a message
 */
function extractKarmaOperations(message: string, senderUserId: string): KarmaOperation[] {
  const operations: KarmaOperation[] = [];
  const processedUsers = new Set<string>(); // To prevent duplicate operations on the same user

  // Process increments (++, +++, etc.)
  let match;
  while ((match = KARMA_INCREMENT_REGEX.exec(message)) !== null) {
    if (!match[1] || !match[2]) continue;
    const targetUserId = match[1];
    const plusChars = match[2];

    // Calculate points based on the number of + characters (minimum 1, maximum MAX_KARMA_CHANGE)
    // ++ = 1 point, +++ = 2 points, ++++ = 3 points, etc.
    const additionalPoints = Math.min(plusChars.length - 2, MAX_KARMA_CHANGE - 1);
    const points = 1 + additionalPoints;

    // Prevent self-karma and duplicates
    if (targetUserId !== senderUserId && !processedUsers.has(targetUserId)) {
      operations.push({ targetUserId, change: points });
      processedUsers.add(targetUserId);
    }
  }

  // Process decrements (--, ---, etc.)
  KARMA_DECREMENT_REGEX.lastIndex = 0; // Reset regex state
  while ((match = KARMA_DECREMENT_REGEX.exec(message)) !== null) {
    if (!match[1] || !match[2]) continue;
    const targetUserId = match[1];
    const minusChars = match[2];

    // Calculate points based on the number of - characters (minimum 1, maximum MAX_KARMA_CHANGE)
    // -- = -1 point, --- = -2 points, ---- = -3 points, etc.
    const additionalPoints = Math.min(minusChars.length - 2, MAX_KARMA_CHANGE - 1);
    const points = 1 + additionalPoints;

    // Prevent self-karma and duplicates
    if (targetUserId !== senderUserId && !processedUsers.has(targetUserId)) {
      operations.push({ targetUserId, change: -points });
      processedUsers.add(targetUserId);
    }
  }

  // Process add operations (+=N)
  KARMA_ADD_REGEX.lastIndex = 0;
  while ((match = KARMA_ADD_REGEX.exec(message)) !== null) {
    if (!match[1] || !match[2]) continue;
    const targetUserId = match[1];
    // Floor the decimal value and cap at MAX_KARMA_CHANGE
    const points = Math.min(Math.floor(parseFloat(match[2])), MAX_KARMA_CHANGE);

    // Prevent self-karma and duplicates
    if (targetUserId !== senderUserId && !processedUsers.has(targetUserId)) {
      operations.push({ targetUserId, change: points });
      processedUsers.add(targetUserId);
    }
  }

  // Process subtract operations (-=N)
  KARMA_SUBTRACT_REGEX.lastIndex = 0;
  while ((match = KARMA_SUBTRACT_REGEX.exec(message)) !== null) {
    if (!match[1] || !match[2]) continue;
    const targetUserId = match[1];
    // Floor the decimal value and cap at MAX_KARMA_CHANGE
    const points = Math.min(Math.floor(parseFloat(match[2])), MAX_KARMA_CHANGE);

    // Prevent self-karma and duplicates
    if (targetUserId !== senderUserId && !processedUsers.has(targetUserId)) {
      operations.push({ targetUserId, change: -points });
      processedUsers.add(targetUserId);
    }
  }

  return operations;
}

/**
 * Apply karma operations to users
 */
async function applyKarmaOperations(
  operations: KarmaOperation[],
  updatedBy: string,
  storage: KVStore,
  logger: Logger,
): Promise<Map<string, KarmaData>> {
  const results = new Map<string, KarmaData>();

  for (const op of operations) {
    try {
      const result = await updateUserKarma(op.targetUserId, op.change, updatedBy, storage);

      results.set(op.targetUserId, result);
      logger.debug('Updated karma', {
        targetUser: op.targetUserId,
        change: op.change,
        newTotal: result.points,
      });
    } catch (error) {
      logger.error(
        'Error updating karma',
        error instanceof Error ? error : new Error(String(error)),
        {
          targetUserId: op.targetUserId,
          change: op.change,
        },
      );
    }
  }

  return results;
}

/**
 * Format a karma response message
 */
function formatKarmaResponse(results: Map<string, KarmaData>): string {
  if (results.size === 0) {
    return 'No karma changes were applied.';
  }

  const parts = [];

  for (const [userId, data] of results.entries()) {
    const change = data.lastChange || 0;
    const message = getKarmaChangeMessage(userId, data.points, change);
    parts.push(message);
  }

  return parts.join(' ');
}

/**
 * Get a randomized message for karma changes
 */
function getKarmaChangeMessage(userId: string, points: number, change: number): string {
  const pluralizedScoreString = points === 1 ? 'camillecoin' : 'camillecoins';

  // Positive messages
  const positiveMessages = [
    `You rock <@${userId}>! Now at ${points}.`,
    `Nice job, <@${userId}>! Your karma just bumped to ${points}.`,
    `Awesome <@${userId}>! You're now at ${points} ${pluralizedScoreString}.`,
  ] as const;

  // Negative messages
  const negativeMessages = [
    `booooo <@${userId}>! Now at ${points}.`,
    `Tssss <@${userId}>. Dropped your karma to ${points}.`,
    `Sorry, but I have to drop <@${userId}>'s karma down to ${points} ${pluralizedScoreString}.`,
  ] as const;

  // Select random message based on whether change is positive or negative
  const messages = change >= 0 ? positiveMessages : negativeMessages;
  const randomIndex = Math.floor(Math.random() * messages.length);

  return messages[randomIndex] ?? messages[0];
}

/**
 * Handle a karma query for a specific user
 */
async function handleKarmaQuery(
  targetUserId: string,
  storage: KVStore,
  logger: Logger,
): Promise<{ response: string }> {
  logger.debug('Handling karma query', { targetUser: targetUserId });

  const karma = await getUserKarma(targetUserId, storage);

  if (!karma) {
    return { response: `<@${targetUserId}> has no karma yet.` };
  }

  return { response: `<@${targetUserId}> has ${karma.points} karma points.` };
}

/**
 * Check if a user is attempting to give themselves karma
 */
function checkForSelfKarmaAttempt(message: string, userId: string): boolean {
  // Reset all regex states
  KARMA_INCREMENT_REGEX.lastIndex = 0;
  KARMA_DECREMENT_REGEX.lastIndex = 0;
  KARMA_ADD_REGEX.lastIndex = 0;
  KARMA_SUBTRACT_REGEX.lastIndex = 0;

  // Check for increment attempts
  let match;
  while ((match = KARMA_INCREMENT_REGEX.exec(message)) !== null) {
    if (match[1] === userId) return true;
  }

  // Check for decrement attempts
  KARMA_DECREMENT_REGEX.lastIndex = 0;
  while ((match = KARMA_DECREMENT_REGEX.exec(message)) !== null) {
    if (match[1] === userId) return true;
  }

  // Check for add operations
  KARMA_ADD_REGEX.lastIndex = 0;
  while ((match = KARMA_ADD_REGEX.exec(message)) !== null) {
    if (match[1] === userId) return true;
  }

  // Check for subtract operations
  KARMA_SUBTRACT_REGEX.lastIndex = 0;
  while ((match = KARMA_SUBTRACT_REGEX.exec(message)) !== null) {
    if (match[1] === userId) return true;
  }

  return false;
}

/**
 * Handle a request for the karma leaderboard
 */
async function handleLeaderboardRequest(
  storage: KVStore,
  logger: Logger,
  slackApiToken?: string,
): Promise<{ response: string }> {
  logger.debug('Handling leaderboard request');

  try {
    // Fetch the leaderboard data from storage
    const leaderboardData = await getKarmaLeaderboard(storage);

    if (!leaderboardData || leaderboardData.length === 0) {
      return { response: 'The karma leaderboard is currently empty!' };
    }

    // Format the leaderboard into a Slack message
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
  // Fetch user information from Slack for better display
  const userInfoPromises = leaderboardData.map(async (entry) => {
    try {
      const userInfo = slackApiToken ? await getSlackUser(entry.userId, slackApiToken) : null;
      return {
        ...entry,
        displayName: userInfo?.real_name || userInfo?.name || `<@${entry.userId}>`,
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

  // Create a formatted message with medals for top performers
  let message = '*:trophy: Karma Leaderboard :trophy:*\n\n';

  usersWithNames.forEach((user, index) => {
    let prefix = `${index + 1}. `;

    // Add medal emoji for top 3
    if (index === 0) prefix = ':first_place_medal: ';
    else if (index === 1) prefix = ':second_place_medal: ';
    else if (index === 2) prefix = ':third_place_medal: ';

    message += `${prefix}*${user.displayName}* - ${user.karma.points} point${user.karma.points !== 1 ? 's' : ''}\n`;
  });

  return message;
}
