import type { Logger } from '../shared/logging/logger';
import type { KVStore } from '../shared/storage/kv-store';
import type { Config } from '../shared/config/config';
import type { KarmaData } from './storage';
import { updateKarmaLeaderboard, updateUserKarma, getUserKarma } from './storage';
import { parseKarmaRequest, parseKarmaOperations, type KarmaOperation } from './commands';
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

  const request = config ? parseKarmaRequest(message, config.slackBotId) : undefined;
  if (request?.kind === 'score') {
    logger.debug('Karma query detected', { targetUserId: request.targetUserId });
    return await handleKarmaQuery(request.targetUserId, storage, logger);
  }
  if (request?.kind === 'leaderboard') {
    logger.debug('Leaderboard request detected');
    return await handleLeaderboardRequest(storage, logger, config?.slackApiToken);
  }
  logger.debug('Checking message for karma adjustments');

  const { operations, selfKarmaAttempt } = parseKarmaOperations(message, userId);

  // If no operations, return early with self-karma flag if detected
  if (operations.length === 0) {
    return { selfKarmaAttempt: selfKarmaAttempt || undefined };
  }

  // Apply all operations
  const results = await applyKarmaOperations(operations, userId, storage, logger);

  // Prepare response
  return {
    response: formatKarmaResponse(results, operations.length),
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

  if (results.size) {
    try {
      await updateKarmaLeaderboard(results, storage);
    } catch (error) {
      // Scores are already saved. Retrying the award would apply it twice.
      logger.error(
        'Failed to update karma leaderboard',
        error instanceof Error ? error : undefined,
      );
    }
  }
  logger.debug('Finished karma adjustments', {
    requestedCount: operations.length,
    appliedCount: results.size,
  });
  return results;
}

/**
 * Format a karma response message
 */
function formatKarmaResponse(results: Map<string, KarmaData>, requested: number): string {
  const parts = [];

  for (const [userId, data] of results.entries()) {
    const change = data.lastChange || 0;
    const message = getKarmaChangeMessage(userId, data.points, change);
    parts.push(message);
  }

  if (results.size < requested) {
    parts.push('I couldn’t confirm all the karma changes. Check the scores before trying again.');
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
