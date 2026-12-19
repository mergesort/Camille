import type { Config } from '../config/config';
import type { Logger } from '../logging/logger';
import { isRecord } from '../validation';
import { Buffer } from 'node:buffer';
import * as crypto from 'node:crypto';

/**
 * Verifies that a request is coming from Slack
 *
 * Implements Slack's request signing process:
 * https://api.slack.com/authentication/verifying-requests-from-slack
 */
export function verifySlackSignature(
  signature: string,
  timestamp: string,
  body: string | Uint8Array,
  signingSecret: string,
): boolean {
  // Check for required parameters
  if (!signature || !/^\d+$/.test(timestamp) || !signingSecret) {
    return false;
  }

  // Check timestamp freshness (within 5 minutes)
  const requestTime = Number(timestamp);
  const currentTime = Math.floor(Date.now() / 1000);
  if (!Number.isSafeInteger(requestTime) || Math.abs(currentTime - requestTime) > 60 * 5) {
    return false; // Request is older than 5 minutes
  }

  if (!/^v0=[a-f0-9]{64}$/.test(signature)) {
    return false;
  }

  const hmac = crypto.createHmac('sha256', signingSecret);
  hmac.update('v0:' + timestamp + ':');
  hmac.update(body);
  return crypto.timingSafeEqual(hmac.digest(), Buffer.from(signature.slice(3), 'hex'));
}

export async function readSlackCallback(request: Request, config: Config, logger: Logger) {
  const secret = config.slackSigningSecret;
  if (!secret) return new Response('Service unavailable', { status: 503 });
  const signature = request.headers.get('x-slack-signature');
  const timestamp = request.headers.get('x-slack-request-timestamp');
  const raw = new Uint8Array(await request.arrayBuffer());
  if (!signature || !timestamp || !verifySlackSignature(signature, timestamp, raw, secret)) {
    logger.warn('Failed Slack signature verification');
    return new Response('Invalid signature', { status: 401 });
  }

  let body: unknown;
  try {
    body = JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(raw));
  } catch {
    return new Response('Invalid JSON', { status: 400 });
  }
  if (!isRecord(body)) return new Response('Invalid envelope', { status: 400 });

  // Slack's initial URL challenge can arrive before the workspace is attached.
  const verification = body['type'] === 'url_verification';
  if (
    (!verification || 'team_id' in body) &&
    (!config.slackCommunityId || body['team_id'] !== config.slackCommunityId)
  ) {
    logger.warn('Rejected Slack workspace');
    return new Response('Forbidden', { status: 403 });
  }
  if (verification) {
    logger.debug('Handling Slack URL verification');
    const challenge = body['challenge'];
    return typeof challenge === 'string'
      ? Response.json({ challenge })
      : new Response('Missing challenge', { status: 400 });
  }
  const event = body['event'];
  if (body['type'] !== 'event_callback' || !isRecord(event)) return new Response('Ignored');

  return { event, eventId: body['event_id'] };
}
