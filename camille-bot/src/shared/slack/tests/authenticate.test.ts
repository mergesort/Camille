import { beforeEach, describe, expect, test, vi } from 'vitest';
import * as crypto from 'node:crypto';
import { allFeatures } from '../../config/tests/test-features';
import type { Config } from '../../config/config';
import type { Logger } from '../../logging/logger';
import { createMockStore } from '../../storage/tests/mock-store';
import { handleSlackEvent } from '../events';
import { verifySlackSignature } from '../authenticate';
import { createSignedRequest, SIGNING_SECRET } from './signed-request';

const logger: Logger = {
  debug: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
};

const storage = createMockStore();

const config: Config = {
  apiHost: 'https://example.com',
  features: allFeatures,
  slackCommunityId: 'T123',
  slackSigningSecret: SIGNING_SECRET,
};

describe('Slack request authentication', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test('rejects requests without authentication headers', async () => {
    const request = new Request('https://example.com/slack/events', {
      method: 'POST',
      body: JSON.stringify({ type: 'url_verification', challenge: 'private-value' }),
    });

    const response = await handleSlackEvent(request, { config, logger, storage });

    expect(response.status).toBe(401);
  });

  test('rejects requests when the signing secret is not configured', async () => {
    const request = createSignedRequest(JSON.stringify({ type: 'url_verification' }));

    const response = await handleSlackEvent(request, {
      config: { ...config, slackSigningSecret: undefined },
      logger,
      storage,
    });

    expect(response.status).toBe(503);
  });

  test('rejects malformed signatures without throwing', async () => {
    const request = createSignedRequest(JSON.stringify({ type: 'url_verification' }), {
      'x-slack-signature': 'v0=short',
    });

    const response = await handleSlackEvent(request, { config, logger, storage });

    expect(response.status).toBe(401);
  });

  test('rejects stale signatures', () => {
    const body = '{}';
    const timestamp = String(Math.floor(Date.now() / 1000) - 301);
    const signature = `v0=${crypto
      .createHmac('sha256', SIGNING_SECRET)
      .update(`v0:${timestamp}:${body}`)
      .digest('hex')}`;

    expect(verifySlackSignature(signature, timestamp, body, SIGNING_SECRET)).toBe(false);
  });

  test('accepts a valid signed URL verification request', async () => {
    const body = JSON.stringify({
      type: 'url_verification',
      challenge: 'verified-challenge',
    });

    const response = await handleSlackEvent(createSignedRequest(body), {
      config,
      logger,
      storage,
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ challenge: 'verified-challenge' });
  });

  test('accepts a valid signed event from the configured workspace', async () => {
    const body = JSON.stringify({
      type: 'event_callback',
      team_id: config.slackCommunityId,
      event: { type: 'app_home_opened' },
    });

    const response = await handleSlackEvent(createSignedRequest(body), {
      config,
      logger,
      storage,
    });

    expect(response.status).toBe(200);
  });

  test('rejects a valid signed request from another workspace', async () => {
    const body = JSON.stringify({
      type: 'event_callback',
      team_id: 'T456',
      event: { type: 'message', text: 'hello' },
    });

    const response = await handleSlackEvent(createSignedRequest(body), {
      config,
      logger,
      storage,
    });

    expect(response.status).toBe(403);
  });

  test('rejects a valid signed request without a workspace', async () => {
    const body = JSON.stringify({
      type: 'event_callback',
      event: { type: 'message', text: 'hello' },
    });

    const response = await handleSlackEvent(createSignedRequest(body), {
      config,
      logger,
      storage,
    });

    expect(response.status).toBe(403);
  });

  test('a signed challenge with an explicit foreign workspace is rejected', async () => {
    const request = createSignedRequest(
      JSON.stringify({ type: 'url_verification', team_id: 'TOTHER', challenge: 'challenge' }),
    );
    expect((await handleSlackEvent(request, { config, logger, storage })).status).toBe(403);
  });

  test('a signed malformed payload is a client error', async () => {
    expect(
      (await handleSlackEvent(createSignedRequest('{'), { config, logger, storage })).status,
    ).toBe(400);
  });
});
