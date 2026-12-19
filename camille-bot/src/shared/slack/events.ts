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
  const logger =
    typeof eventId === 'string' && /^Ev[A-Za-z0-9]+$/.test(eventId)
      ? (options.logger.forEvent?.(eventId) ?? options.logger)
      : options.logger;
  logger.info('Authenticated Slack event', {
    retryNum: retry && /^\d{1,3}$/.test(retry) ? Number(retry) : null,
    retryReason:
      reason &&
      [
        'http_timeout',
        'http_error',
        'connection_failed',
        'ssl_error',
        'too_many_redirects',
        'unknown_error',
      ].includes(reason)
        ? reason
        : null,
  });

  const start = Date.now();
  const work = dispatch(event, { ...options, logger }, retry !== null)
    .catch(() => logger.error('Slack event failed'))
    .finally(() =>
      logger.debug('Finished Slack event processing', { durationMs: Date.now() - start }),
    );
  if (ctx) {
    ctx.waitUntil(work);
    logger.debug('Scheduled Slack event and returning acknowledgement');
  } else await work;
  return new Response('Event received');
}
