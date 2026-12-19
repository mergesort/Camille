import type Big from 'big.js';
import {
  parseTopicForHours,
  generateUpdatedTopic,
  formatNumberWithCommas,
  formatSuccessResponse,
} from './topic';
import type { Logger } from '../shared/logging/logger';
import type { Config } from '../shared/config/config';
import { parseLostHoursCommand, formatCrossPostMessage } from './command';
import {
  getSlackChannelInfo,
  updateSlackChannelTopic,
  updateSlackChannelDescription,
  sendSlackMessage,
  MissingScopeError,
  SlackRejection,
} from '../shared/slack/messaging';

enum ProcessingStatus {
  SUCCESS = 'success',
  PARTIAL = 'partial',
  UNCERTAIN = 'uncertain',
  NO_MATCH = 'no_match',
  ERROR = 'error',
}

export interface LostHoursResult {
  status: ProcessingStatus;
  response: string | null;
  oldHours?: number;
  newHours?: number;
  increment?: number;
}

// Only guard overlapping read/write cycles in this isolate. Other isolates
// and manual Slack edits can still change the topic independently.
const updatingChannels = new Set<string>();

export async function processLostHoursMessage(
  messageText: string,
  userId: string,
  sourceChannel: string,
  logger: Logger,
  config: Config,
): Promise<LostHoursResult> {
  try {
    if (!config.slackApiToken) {
      logger.error('Cannot process lost-hours: API token is missing');
      return {
        status: ProcessingStatus.ERROR,
        response: 'Sorry, I cannot update lost hours right now (missing API token).',
      };
    }

    const lostHoursChannelId = config.lostHoursChannelId;
    if (!lostHoursChannelId) {
      logger.debug('Lost hours feature not configured: LOST_HOURS_CHANNEL_ID not set');
      return {
        status: ProcessingStatus.NO_MATCH,
        response: null,
      };
    }

    const command = parseLostHoursCommand(messageText, lostHoursChannelId);
    if (command.kind === 'negative') {
      logger.warn('Detected malformed negative syntax in lost-hours command', {
        userId,
      });
      return {
        status: ProcessingStatus.ERROR,
        response:
          'Invalid syntax. Use `#lost-hours -= 5` to subtract hours, not `+= -5`. The operator (+/-) determines the direction.',
      };
    }

    if (command.kind === 'no_match') {
      logger.debug('Message did not match lost-hours pattern');
      return {
        status: ProcessingStatus.NO_MATCH,
        response: null,
      };
    }

    if (command.kind === 'invalid') {
      logger.warn('Invalid lost-hours value', {
        operator: command.operator,
        userId,
      });
      return {
        status: ProcessingStatus.ERROR,
        response: 'Invalid value. Please use a positive number up to 1000.',
      };
    }

    const { operator, amount, context } = command;
    const result = await updateChannelHours(
      lostHoursChannelId,
      config.slackApiToken,
      operator,
      amount,
      logger,
    );
    if (result.status !== ProcessingStatus.SUCCESS) return result;

    if (sourceChannel !== lostHoursChannelId) {
      const crossPostMessage = formatCrossPostMessage(userId, operator, amount, context);

      try {
        await sendSlackMessage({
          channel: lostHoursChannelId,
          text: crossPostMessage,
          token: config.slackApiToken,
        });

        logger.info('Cross-posted lost hours context to #lost-hours', {
          sourceChannel,
          userId,
        });
      } catch (error) {
        logger.error(
          'Failed to cross-post lost hours',
          error instanceof Error ? error : new Error(String(error)),
        );
      }
    }

    return result;
  } catch (error) {
    if (error instanceof MissingScopeError) {
      logger.error('Missing OAuth scope for lost-hours feature', error);
      return {
        status: ProcessingStatus.ERROR,
        response: `The lost-hours feature requires additional permissions. Please add the "${error.neededScope}" OAuth scope to the Slack app and reinstall it.`,
      };
    }

    logger.error(
      'Error processing lost-hours message',
      error instanceof Error ? error : new Error(String(error)),
    );

    return {
      status: ProcessingStatus.ERROR,
      response: 'Sorry, there was an error updating the lost hours. Please try again later.',
    };
  }
}

async function updateChannelHours(
  channel: string,
  token: string,
  operator: string,
  amount: Big,
  logger: Logger,
): Promise<LostHoursResult> {
  const rawValue = amount.toNumber();
  const changeValue = operator === '+' ? rawValue : -rawValue;
  logger.info('Detected lost-hours modification', {
    operator,
    rawValue,
    changeValue,
  });

  if (updatingChannels.has(channel)) {
    logger.warn('Lost-hours update already in progress');
    return {
      status: ProcessingStatus.ERROR,
      response: 'I’m already updating the lost-hours topic. Check the total before trying again.',
    };
  }
  updatingChannels.add(channel);
  try {
    const { topic: currentTopic } = await getSlackChannelInfo({ channel, token });

    const currentHours = parseTopicForHours(currentTopic, logger);

    if (currentHours === null) {
      logger.error('Failed to parse current hours from topic');
      return {
        status: ProcessingStatus.ERROR,
        response:
          'Sorry, I could not parse the current lost hours from the channel topic. The topic format may have changed.',
      };
    }

    const newHours = operator === '+' ? currentHours.plus(amount) : currentHours.minus(amount);

    if (newHours.lt(0)) {
      logger.warn('Lost hours cannot go negative', {
        currentHours: currentHours.toNumber(),
        changeValue,
      });
      return {
        status: ProcessingStatus.ERROR,
        response: `Cannot subtract ${amount.toFixed()} hours. Current total is only ${formatNumberWithCommas(currentHours)} hours.`,
      };
    }

    const totals = {
      oldHours: currentHours.toNumber(),
      newHours: newHours.toNumber(),
      increment: changeValue,
    };
    const response = formatSuccessResponse(currentHours, newHours, operator, amount);
    const newTopic = generateUpdatedTopic(currentTopic, newHours);

    try {
      await updateSlackChannelTopic({
        channel,
        topic: newTopic,
        token,
      });
    } catch (error) {
      if (error instanceof MissingScopeError || error instanceof SlackRejection) throw error;
      logger.error(
        'Lost-hours topic write could not be confirmed',
        error instanceof Error ? error : undefined,
      );
      return {
        status: ProcessingStatus.UNCERTAIN,
        response:
          'I couldn’t confirm the update. Check the channel topic before trying again to avoid counting those hours twice.',
      };
    }
    try {
      await updateSlackChannelDescription({
        channel,
        purpose: newTopic,
        token,
      });
    } catch (error) {
      logger.error(
        'Lost-hours purpose write could not be confirmed',
        error instanceof Error ? error : undefined,
      );
      return {
        status: ProcessingStatus.PARTIAL,
        ...totals,
        response:
          response +
          ' I saved the topic but couldn’t confirm the channel description. Don’t repeat the command.',
      };
    }
    logger.info('Successfully updated lost hours', {
      oldHours: totals.oldHours,
      change: changeValue,
      newHours: totals.newHours,
    });

    return {
      status: ProcessingStatus.SUCCESS,
      response,
      ...totals,
    };
  } finally {
    updatingChannels.delete(channel);
  }
}
