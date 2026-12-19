import { beforeEach, describe, expect, test, vi } from 'vitest';
import { createMemoryStore } from '../../../link-tracking/tests/test-store';
import { hasProcessedLinkShare, storeLink } from '../../../link-tracking/storage';
import { allFeatures } from '../../config/tests/test-features';
import * as crypto from 'node:crypto';
import type { Config } from '../../config/config';
import { CloudflareLogger, type Logger } from '../../logging/logger';
import { createMockStore } from '../../storage/tests/mock-store';
import { handleSlackEvent } from '../events';
import { verifySlackSignature } from '../utils';
import * as karmaModule from '../../../karma/karma';
const SIGNING_SECRET = 'test-signing-secret';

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

function createSignedRequest(body: string, overrides: Record<string, string> = {}): Request {
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = `v0=${crypto
    .createHmac('sha256', SIGNING_SECRET)
    .update(`v0:${timestamp}:${body}`)
    .digest('hex')}`;

  return new Request('https://example.com/slack/events', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-slack-request-timestamp': timestamp,
      'x-slack-signature': signature,
      ...overrides,
    },
    body,
  });
}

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
});

describe('signed feature dispatch', () => {
  const options = {
    config: {
      apiHost: 'https://example.com',
      slackApiToken: 'test-token',
      slackBotId: 'U12345678',
      features: allFeatures,
      slackCommunityId: 'T12345678',
      slackSigningSecret: SIGNING_SECRET,
    },
    logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    storage: createMockStore(),
  };
  const message = {
    type: 'message',
    user: 'U23456789',
    channel: 'C12345678',
    ts: '1712345678.123456',
    text: '<https://x.com/user/status/1?a=abc>',
  };

  async function dispatchMessage(overrides = {}, flags: Partial<typeof allFeatures> = {}) {
    const request = createSignedRequest(
      JSON.stringify({
        type: 'event_callback',
        team_id: options.config.slackCommunityId,
        event: { ...message, ...overrides },
      }),
    );
    const response = await handleSlackEvent(request, {
      ...options,
      config: {
        ...options.config,
        lostHoursChannelId: 'C12345678',
        features: { ...allFeatures, ...flags },
      },
    });
    expect(response.status).toBe(200);
  }

  async function postMessage(overrides = {}) {
    await dispatchMessage(overrides);
    expect(options.logger.error).not.toHaveBeenCalled();
  }

  const fetchMock = vi.fn();
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(Date, 'now').mockReturnValue(1712345679000);
    vi.spyOn(global, 'fetch').mockImplementation(fetchMock);
    fetchMock.mockImplementation(async () => Response.json({ ok: true }));
  });

  function signedEvent(event: object, headers = {}) {
    return createSignedRequest(
      JSON.stringify({ type: 'event_callback', team_id: options.config.slackCommunityId, event }),
      headers,
    );
  }

  test('a signed retry records a missed share without repeating link context', async () => {
    const history = createMemoryStore();
    const url = 'https://example.org/docs';
    const event = { ...message, text: '<' + url + '>' };
    const withHistory = { ...options, storage: history };
    await handleSlackEvent(signedEvent({ ...event, ts: '1712345676.000001' }), withHistory);
    const response = await handleSlackEvent(
      signedEvent(event, {
        'x-slack-retry-num': '1',
        'x-slack-retry-reason': 'http_timeout',
      }),
      withHistory,
    );
    expect(response.status).toBe(200);
    expect(fetchMock).not.toHaveBeenCalled();
    await expect(hasProcessedLinkShare(url, event.channel, event.ts, history)).resolves.toBe(true);

    await handleSlackEvent(signedEvent({ ...event, ts: '1712345679.000001' }), withHistory);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[1].body).toContain('p1712345676000001');
  });

  test('ignores a deletion without the original message', async () => {
    await postMessage({ subtype: 'message_deleted' });
    expect(options.storage.set).not.toHaveBeenCalled();
    expect(options.storage.get).not.toHaveBeenCalled();
    expect(options.storage.delete).not.toHaveBeenCalled();
  });

  test('deletes the original share even when the deletion has a different timestamp', async () => {
    const linkStorage = createMemoryStore();
    const deletionTs = '1712345679.000000';
    const request = signedEvent({
      type: 'message',
      channel: message.channel,
      subtype: 'message_deleted',
      ts: deletionTs,
      previous_message: message,
    });
    await handleSlackEvent(request, { ...options, storage: linkStorage });
    const url = 'https://x.com/user/status/1?a=abc';
    await expect(
      hasProcessedLinkShare(url, message.channel, message.ts, linkStorage),
    ).resolves.toBe(true);
    await expect(
      hasProcessedLinkShare(url, message.channel, deletionTs, linkStorage),
    ).resolves.toBe(false);
    expect(linkStorage.entries).toHaveLength(1);
    expect(linkStorage.entries[0]?.[0]).toMatch(/:0-deleted$/);
  });

  test('acknowledges Slack while the reply is pending and keeps it alive with waitUntil', async () => {
    let finish!: (response: Response) => void;
    const pending = new Promise<Response>((resolve) => {
      finish = resolve;
    });
    fetchMock.mockReturnValueOnce(pending);
    const waitUntil = vi.fn();
    const response = await handleSlackEvent(signedEvent(message), options, { waitUntil });
    expect(response.status).toBe(200);
    expect(waitUntil).toHaveBeenCalledTimes(1);
    const work = waitUntil.mock.calls[0]?.[0];
    const finished = vi.fn();
    const completion = work.then(finished);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(finished).not.toHaveBeenCalled();
    finish(Response.json({ ok: true }));
    await completion;
    expect(finished).toHaveBeenCalledTimes(1);
  });

  test('rejects altered bytes before scheduling work', async () => {
    const original = signedEvent(message);
    const altered = new Request(original, { body: (await original.clone().text()) + ' ' });
    const waitUntil = vi.fn();
    expect((await handleSlackEvent(altered, options, { waitUntil })).status).toBe(401);
    expect(waitUntil).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test('logs the authenticated event ID without message text, raw retries or Slack errors', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    fetchMock.mockRejectedValueOnce(
      Object.assign(new Error('private-failure'), { name: 'private-name' }),
    );
    const request = createSignedRequest(
      JSON.stringify({
        event_id: 'Ev123',
        type: 'event_callback',
        team_id: options.config.slackCommunityId,
        event: { ...message, text: 'private-message ' + message.text },
      }),
      { 'x-slack-retry-reason': 'private-reason', 'x-slack-retry-num': '1' },
    );
    await handleSlackEvent(request, { ...options, logger: new CloudflareLogger('test') });
    const lines = log.mock.calls.map(([line]) => JSON.parse(line));
    expect(lines).toContainEqual(expect.objectContaining({ eventId: 'Ev123', retryNum: 1 }));
    expect(lines).toContainEqual(
      expect.objectContaining({ eventId: 'Ev123', message: 'Failed to send auto-response' }),
    );
    expect(JSON.stringify(lines)).not.toMatch(/private-|x\.com|test-token|test-signing-secret/);
  });

  test('traces link replies and deletions by event without logging the links', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const eventLogger = new CloudflareLogger('test');
    const share = { ...message, text: '<https://example.com/private-path>' };
    const linkStorage = createMemoryStore();
    const url = 'https://example.com/private-path';
    await storeLink(
      url,
      {
        url,
        channelId: message.channel,
        messageId: '1712345610.000001',
        thread_ts: '1712345600.000001',
        userId: 'U999',
        timestamp: '2024-04-05T19:33:30Z',
      },
      linkStorage,
    );
    for (const [event_id, event] of [
      ['EvShare', share],
      [
        'EvDelete',
        {
          channel: message.channel,
          type: 'message',
          subtype: 'message_deleted',
          previous_message: share,
        },
      ],
    ]) {
      const request = createSignedRequest(
        JSON.stringify({
          type: 'event_callback',
          team_id: options.config.slackCommunityId,
          event_id,
          event,
        }),
      );
      await handleSlackEvent(request, { ...options, logger: eventLogger, storage: linkStorage });
    }
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(linkStorage.entries).toHaveLength(3);
    const lines = log.mock.calls.map(([line]) => JSON.parse(line));
    expect(lines).toContainEqual(
      expect.objectContaining({ eventId: 'EvShare', threaded: true, linkIndex: 0 }),
    );
    expect(lines).toContainEqual(
      expect.objectContaining({ eventId: 'EvShare', message: 'Sent link context response' }),
    );
    expect(lines).toContainEqual(
      expect.objectContaining({
        eventId: 'EvDelete',
        message: 'Link deletion complete',
        deletedCount: 1,
      }),
    );
    expect(JSON.stringify(lines)).not.toMatch(
      /private-path|example\.com|slack\.com|test-token|test-signing-secret|1712345610/,
    );
  });

  test('a signed challenge with an explicit foreign workspace is rejected', async () => {
    const request = createSignedRequest(
      JSON.stringify({ type: 'url_verification', team_id: 'TOTHER', challenge: 'challenge' }),
    );
    expect((await handleSlackEvent(request, options)).status).toBe(403);
  });

  test('a signed malformed payload is a client error', async () => {
    expect((await handleSlackEvent(createSignedRequest('{'), options)).status).toBe(400);
  });

  test.each([{ bot_id: 'B123' }, { subtype: 'bot_message' }, { user: options.config.slackBotId }])(
    'ignores bot messages %j',
    async (overrides) => {
      await dispatchMessage(overrides);
      expect(fetchMock).not.toHaveBeenCalled();
      expect(options.storage.get).not.toHaveBeenCalled();
      expect(options.storage.set).not.toHaveBeenCalled();
    },
  );

  test('stores the link even when the karma handler fails', async () => {
    const karma = vi.spyOn(karmaModule, 'processKarmaMessage');
    karma.mockRejectedValueOnce(new Error('unavailable'));
    await dispatchMessage();
    expect(options.logger.error).toHaveBeenCalledWith('Karma failed', expect.any(Error));
    expect(options.storage.set).toHaveBeenCalledWith(
      expect.stringMatching(/^link:[a-f0-9]{64}:/),
      expect.anything(),
      expect.anything(),
    );
  });

  test('a failed greeting does not prevent a link from being recorded', async () => {
    fetchMock
      .mockResolvedValueOnce(Response.json({ ok: true }))
      .mockRejectedValueOnce(new Error('offline'));
    await dispatchMessage({ text: 'hello <@U12345678> ' + message.text }, { cleanLinks: false });
    expect(options.storage.set).toHaveBeenCalledWith(
      expect.stringMatching(/^link:[a-f0-9]{64}:/),
      expect.objectContaining({ messageId: message.ts }),
      expect.anything(),
    );
  });

  test.each(['internal_error', 'fatal_error', undefined])(
    'asks the user to check the topic after an ambiguous write (Slack error %s)',
    async (error) => {
      let topic = 'Cumulatively, 20 hours lost';
      fetchMock.mockImplementation(async (url: string, request: RequestInit) => {
        if (url.includes('conversations.info')) {
          return Response.json({ ok: true, channel: { topic: { value: topic } } });
        }
        if (url.endsWith('conversations.setTopic')) {
          topic = JSON.parse(String(request.body)).topic;
          return Response.json({ ok: false, error });
        }
        return Response.json({ ok: true });
      });

      await dispatchMessage({ text: '<#C12345678|lost-hours> += 5' });

      expect(topic).toBe('Cumulatively, 25 hours lost');
      expect(fetchMock.mock.calls.map(([url]) => new URL(url).pathname)).toEqual([
        '/api/conversations.info',
        '/api/conversations.setTopic',
        '/api/chat.postMessage',
      ]);
      const reply = JSON.parse(fetchMock.mock.calls[2]?.[1].body);
      expect(reply.thread_ts).toBe(message.ts);
      expect(reply.text).toContain('Check the channel topic');
      expect(reply.text).not.toContain('Please try again later');
    },
  );

  test('preserves karma reply placement', async () => {
    const text = '<@U34567890> ++';
    await dispatchMessage({ text });
    await dispatchMessage({ text, thread_ts: '1700000000.123456' });
    const replies = fetchMock.mock.calls.map(([, request]) => JSON.parse(request.body));
    expect(replies).toHaveLength(2);
    expect(replies[0]).not.toHaveProperty('thread_ts');
    expect(replies[1].thread_ts).toBe('1700000000.123456');
  });

  test('a failed wave does not prevent a threaded greeting', async () => {
    fetchMock.mockRejectedValueOnce(new Error('offline'));
    await dispatchMessage({ text: 'hello <@U12345678>' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(JSON.parse(fetchMock.mock.calls[1]?.[1].body).thread_ts).toBe(message.ts);
  });

  test('unfurls successful Bluesky posts even when another request fails', async () => {
    const good = 'https://bsky.app/profile/did:plc:good/post/abc';
    const bad = 'https://bsky.app/profile/did:plc:bad/post/xyz';
    fetchMock.mockImplementation(async (url: string) => {
      if (url.includes('bad')) throw new Error('offline');
      if (url.includes('chat.unfurl')) return Response.json({ ok: true });
      return Response.json({
        thread: {
          post: {
            author: { handle: 'example.com' },
            record: { text: 'Hello', createdAt: '2026-01-01T00:00:00Z' },
          },
        },
      });
    });
    await dispatchMessage({
      type: 'link_shared',
      message_ts: message.ts,
      links: [{ url: bad }, { url: good }],
    });
    const call = fetchMock.mock.calls.find(([url]) => url.includes('chat.unfurl'));
    expect(Object.keys(JSON.parse(call?.[1].body).unfurls)).toEqual([good]);
  });

  test.each([true, false])('finds a prior clean share with cleanLinks=%s', async (cleanLinks) => {
    const handler = {
      ...options,
      storage: createMemoryStore(),
      config: { ...options.config, features: { ...allFeatures, cleanLinks } },
    };
    const first = { ...message, text: '<https://youtu.be/abc?t=45>' };
    await handleSlackEvent(signedEvent(first), handler);
    expect(fetchMock).not.toHaveBeenCalled();
    await handleSlackEvent(
      signedEvent({
        ...message,
        ts: '1712345679.000001',
        text: '<https://youtu.be/abc?si=x&amp;t=45|Watch>',
      }),
      handler,
    );
    const replies = fetchMock.mock.calls.map(([, init]) => JSON.parse(init.body).text);
    expect(replies).toContainEqual(expect.stringContaining('p1712345678123456'));
    expect(replies).toHaveLength(cleanLinks ? 2 : 1);
    if (cleanLinks)
      expect(replies).toContainEqual(expect.stringContaining('<https://youtu.be/abc?t=45>'));
  });

  test('skips both Slack and KV when link features are off', async () => {
    await dispatchMessage({}, { cleanLinks: false, linkTracking: false });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(options.storage.list).not.toHaveBeenCalled();
    expect(options.storage.get).not.toHaveBeenCalled();
    expect(options.storage.set).not.toHaveBeenCalled();
  });

  test('cleans links without recording history or sending language guidance', async () => {
    await dispatchMessage(
      { text: 'Hey guys, ' + message.text },
      { linkTracking: false, inclusiveLanguage: false },
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.parse(fetchMock.mock.calls[0]?.[1].body).text).toBe(
      'I removed the known tracking parameters.\n<https://x.com/user/status/1>',
    );
    expect(options.storage.list).not.toHaveBeenCalled();
    expect(options.storage.get).not.toHaveBeenCalled();
    expect(options.storage.set).not.toHaveBeenCalled();
  });

  test('keeps language guidance and history when cleaning is off', async () => {
    await dispatchMessage({ text: 'Hey guys, ' + message.text }, { cleanLinks: false });
    const reply = JSON.parse(fetchMock.mock.calls[0]?.[1].body);
    expect(reply.text).toContain('promote inclusivity');
    expect(reply.text).not.toContain('x.com/');
    expect(options.storage.set).toHaveBeenCalledWith(
      expect.stringMatching(/^link:[a-f0-9]{64}:/),
      expect.objectContaining({ url: 'https://x.com/user/status/1?a=abc' }),
      expect.anything(),
    );
  });

  test('only advertises enabled commands in ephemeral help', async () => {
    await dispatchMessage(
      { text: '<@U12345678> help' },
      {
        karma: false,
        lostHours: false,
        cleanLinks: false,
        greetings: false,
        inclusiveLanguage: false,
      },
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe('https://slack.com/api/chat.postEphemeral');
    expect(JSON.parse(fetchMock.mock.calls[0]?.[1].body).text).toBe(
      '*Available Commands*\n\n*Help*\n• `@camille help` - Show this help message',
    );
  });

  test.each([
    ['help', { text: '<@U12345678> help' }],
    ['greetings', { text: 'hello <@U12345678>' }],
    ['karma', { text: '<@U34567890> ++' }],
    ['lostHours', { text: '<#C12345678|lost-hours> += 5' }],
    ['linkTracking', { subtype: 'message_deleted', text: undefined, previous_message: message }],
    [
      'blueskyUnfurls',
      {
        type: 'link_shared',
        message_ts: message.ts,
        links: [{ url: 'https://bsky.app/profile/test.example/post/abc' }],
      },
    ],
  ] as const)('disabling %s prevents external work', async (key, event) => {
    await dispatchMessage(event, { [key]: false });
    expect(options.logger.error).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(options.storage.get).not.toHaveBeenCalled();
    expect(options.storage.list).not.toHaveBeenCalled();
    expect(options.storage.set).not.toHaveBeenCalled();
    expect(options.storage.delete).not.toHaveBeenCalled();
  });

  test('starts a thread without previews and continues to track the original link', async () => {
    await postMessage();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe('https://slack.com/api/chat.postMessage');
    expect(JSON.parse(fetchMock.mock.calls[0]?.[1].body)).toEqual({
      channel: message.channel,
      thread_ts: message.ts,
      text: 'I removed the known tracking parameters.\n<https://x.com/user/status/1>',
      unfurl_links: false,
      unfurl_media: false,
    });
    expect(options.storage.set).toHaveBeenCalledWith(
      expect.stringMatching(/^link:[a-f0-9]{64}:/),
      expect.objectContaining({ url: 'https://x.com/user/status/1?a=abc' }),
      expect.anything(),
    );
  });

  test.each([
    ['HTTP 429', new Response('rate limited', { status: 429 })],
    ['not_in_channel', new Response('{"ok":false,"error":"not_in_channel"}')],
  ])('logs %s and still tracks the original link', async (reason, response) => {
    fetchMock.mockResolvedValueOnce(response);
    await dispatchMessage();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(options.logger.error).toHaveBeenCalledWith(
      'Failed to send auto-response',
      expect.objectContaining({ message: expect.stringContaining(reason) }),
    );
    expect(options.storage.set).toHaveBeenCalledWith(
      expect.stringMatching(/^link:[a-f0-9]{64}:/),
      expect.objectContaining({ url: 'https://x.com/user/status/1?a=abc' }),
      expect.anything(),
    );
  });

  test('tracks the original link when Slack rejects the karma reply', async () => {
    fetchMock.mockImplementation(async (_, request) => {
      const { text } = JSON.parse(request.body);
      return text.includes('<@U34567890>')
        ? new Response('{"ok":false,"error":"ratelimited"}')
        : new Response('{"ok":true}');
    });

    await dispatchMessage({ text: `<@U34567890> ++ ${message.text}` });

    expect(options.storage.set).toHaveBeenCalledWith(
      expect.stringMatching(/^link:[a-f0-9]{64}:/),
      expect.objectContaining({ url: 'https://x.com/user/status/1?a=abc' }),
      expect.anything(),
    );
    expect(options.logger.error).toHaveBeenCalledWith(
      'Failed to send karma response',
      expect.objectContaining({ message: expect.stringContaining('ratelimited') }),
    );
  });

  test('combines language guidance and distinct links in one existing thread reply', async () => {
    const thread_ts = '1712345677.123456';
    await postMessage({
      thread_ts,
      text: `Hey guys, ${message.text} ${message.text} <https://youtu.be/abc?si=id&amp;t=30&amp;list=foo|watch>`,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const reply = JSON.parse(fetchMock.mock.calls[0]?.[1].body);
    expect(reply.thread_ts).toBe(thread_ts);
    expect(reply.text).toContain('promote inclusivity');
    expect(reply.text.split('\n').slice(-2)).toEqual([
      '<https://x.com/user/status/1>',
      '<https://youtu.be/abc?t=30&amp;list=foo>',
    ]);
  });

  test.each([
    { bot_id: 'B12345678' },
    { user: options.config.slackBotId },
    { text: '<https://x.com/user/status/1>' },
  ])('does not reply to bots or clean links (%j)', async (overrides) => {
    await postMessage(overrides);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
