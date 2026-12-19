import type { Env } from './shared/config/config';
import { getConfig } from './shared/config/config';
import { CloudflareLogger } from './shared/logging/logger';
import { CloudflareKVStore } from './shared/storage/kv-store';
import { handleSlackEvent } from './shared/slack/events';

const logger = new CloudflareLogger('camille-bot');

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    try {
      const url = new URL(request.url);
      const path = url.pathname;
      const method = request.method;

      // Root endpoint - health check
      if (method === 'GET' && path === '/') {
        return new Response('Camille Bot is running!', {
          headers: { 'Content-Type': 'text/plain' },
        });
      }

      // Slack events endpoint
      if (path === '/slack/events') {
        logger.debug('Handling Slack events endpoint', { method });

        // GET requests to the events endpoint
        if (method === 'GET') {
          return new Response('Slack Events endpoint is ready. POST requests only.', {
            headers: { 'Content-Type': 'text/plain' },
          });
        }

        // POST requests (actual Slack events)
        if (method === 'POST') {
          return await handleSlackEvent(
            request,
            {
              config: getConfig(env),
              storage: new CloudflareKVStore(env.kv),
              logger: new CloudflareLogger('slack-events'),
            },
            ctx,
          );
        }

        // Method not allowed for other methods to /slack/events
        return new Response('Method not allowed for Slack Events endpoint', {
          status: 405,
          headers: { 'Content-Type': 'text/plain' },
        });
      }

      // Fallback for unhandled paths
      return new Response('Not found', {
        status: 404,
        headers: { 'Content-Type': 'text/plain' },
      });
    } catch (error: unknown) {
      logger.error(
        'Unhandled request error',
        error instanceof Error ? error : new Error(String(error)),
      );

      return new Response('Internal server error', {
        status: 500,
        headers: { 'Content-Type': 'text/plain' },
      });
    }
  },
} satisfies ExportedHandler<Env>;
