import { safeRetryReason } from '../logging/logger';
import { readSlackCallback } from './authenticate';
import type { SlackEventHandlerOptions } from './types';
import { dispatch } from './dispatch';

export async function handleSlackEvent(
  request: Request,
  options: SlackEventHandlerOptions,
  ctx?: Pick<ExecutionContext, 'waitUntil'>,
): Promise<Response> {
  const callback = await readSlackCallback(request, options.config, options.logger);
  if (callback instanceof Response) return callback;
  const { event, eventId } = callback;
  const retry = request.headers.get('x-slack-retry-num');
  const reason = request.headers.get('x-slack-retry-reason');
  const id =
    typeof eventId === 'string' && /^Ev[A-Za-z0-9]{1,64}$/.test(eventId)
      ? eventId
      : crypto.randomUUID();
  const logger = options.logger.forEvent?.(id) ?? options.logger;
  logger.info('Authenticated Slack event', {
    retryNum: retry && /^\d{1,3}$/.test(retry) ? Number(retry) : null,
    retryReason: safeRetryReason(reason),
  });

  const start = Date.now();
  const work = dispatch(event, { ...options, logger }, retry !== null)
    .catch((error: unknown) =>
      logger.error('Slack event failed', error instanceof Error ? error : undefined),
    )
    .finally(() =>
      logger.debug('Finished Slack event processing', { durationMs: Date.now() - start }),
    );
  if (ctx) {
    ctx.waitUntil(work);
    logger.debug('Scheduled Slack event and returning acknowledgement');
  } else await work;
  return new Response('Event received');
}
