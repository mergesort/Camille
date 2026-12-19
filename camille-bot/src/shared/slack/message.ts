import { stripSlackCode } from './text';
import { processKarmaMessage } from '../../karma';
import { processMessageLinks } from '../../link-tracking';
import { processHelpCommand } from '../../help';
import { processGreeting } from '../../greetings';
import { processMessageForAutoResponse } from '../../auto-responder';
import { processLostHoursMessage } from '../../lost-hours';
import {
  readSlackMessage,
  sendSlackMessage,
  sendSlackEphemeralMessage,
  addSlackReaction,
} from './messaging';
import type { SlackEventHandlerOptions, SlackMessage } from './types';

export async function handleMessage(
  message: SlackMessage,
  { config, logger, storage }: SlackEventHandlerOptions,
  token: string,
  retry: boolean,
) {
  const { channel, user, ts, thread_ts: thread } = message;
  // Keep a boundary so removing code cannot join a mention to an unrelated operator.
  const text = stripSlackCode(message.text, '…');
  const { features } = config;
  const reply = { channel, token, thread_ts: thread || ts };

  // A failed notification must not cancel an unrelated write.
  async function attempt<T>(failure: string, work: () => T | Promise<T>) {
    try {
      return await work();
    } catch (error) {
      logger.error(failure, error instanceof Error ? error : undefined);
      return undefined;
    }
  }

  if (features.help) {
    const help = await attempt('Help failed', () => processHelpCommand(text, logger, config));
    if (help) {
      await sendSlackEphemeralMessage({ channel, user, token, text: help });
      logger.debug('Sent ephemeral help response');
      return;
    }
  }
  const tasks: Promise<void>[] = [];
  if (features.greetings) {
    tasks.push(
      attempt('Greeting failed', async () => {
        const greeting = processGreeting(text, user, logger, config);
        if (!greeting) return;
        await attempt('Wave failed', async () => {
          await addSlackReaction({ channel, token, timestamp: ts, reaction: 'wave' });
          logger.debug('Added wave reaction');
        });
        await sendSlackMessage({ ...reply, text: greeting });
        logger.debug('Sent greeting response');
      }),
    );
  }
  if (features.cleanLinks || features.inclusiveLanguage)
    tasks.push(
      attempt('Failed to send auto-response', async () => {
        const response = processMessageForAutoResponse(message.text, user, logger, features);
        if (response) {
          await sendSlackMessage({
            ...reply,
            text: response,
            unfurl_links: false,
            unfurl_media: false,
          });
          logger.debug('Sent auto-response');
        }
      }),
    );
  if (features.lostHours)
    tasks.push(
      attempt('Lost hours failed', async () => {
        const result = await processLostHoursMessage(text, user, channel, logger, config);
        if (result.response) {
          logger.info('Lost-hours command completed', { outcome: result.status });
          await sendSlackMessage({ ...reply, text: result.response });
          logger.debug('Sent lost-hours response');
        }
      }),
    );
  if (features.karma)
    tasks.push(
      attempt('Karma failed', async () => {
        const result = await processKarmaMessage(text, user, storage, logger, config);
        const response = result.response;
        if (response)
          await attempt('Failed to send karma response', async () => {
            await sendSlackMessage({
              channel,
              token,
              text: response,
              ...(thread ? { thread_ts: thread } : {}),
            });
            logger.debug('Sent karma response');
          });
        if (result.selfKarmaAttempt) {
          await addSlackReaction({ channel, token, timestamp: ts, reaction: 'blob-lol' });
          logger.debug('Added self-karma reaction');
        }
      }),
    );
  if (features.linkTracking)
    tasks.push(
      attempt('Link tracking failed', async () => {
        const result = await processMessageLinks(message, storage, logger, {
          suppressContextResponse: retry,
          readSource: ({ channelId, messageId, thread_ts }) =>
            readSlackMessage(channelId, messageId, token, thread_ts),
        });
        if (result.response) {
          await sendSlackMessage({ ...reply, text: result.response });
          logger.debug('Sent link context response');
        }
      }),
    );
  await Promise.all(tasks);
}
