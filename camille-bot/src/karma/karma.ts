import type { Logger } from '../shared/logging/logger';
import type { KVStore } from '../shared/storage/kv-store';
import type { Config } from '../shared/config/config';
import type { KarmaData } from './storage';
import { updateUserKarma, getUserKarma } from './storage';
import { createKarmaQueryRegex, createLeaderboardRegex } from '../shared/regex/patterns';
import { parseKarmaOperations, type KarmaOperation } from './commands';
import { handleLeaderboardRequest } from './leaderboard';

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

  const { operations, selfKarmaAttempt } = parseKarmaOperations(message, userId);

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
