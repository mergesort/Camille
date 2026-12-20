import { beforeEach, describe, expect, test, vi } from 'vitest';
import { createMemoryStore } from '../../../link-tracking/tests/test-store';
import { hasProcessedLinkShare, storeLink } from '../../../link-tracking/storage';
import { allFeatures } from '../../config/tests/test-features';
import { CloudflareLogger } from '../../logging/logger';
import { createMockStore } from '../../storage/tests/mock-store';
import { handleSlackEvent } from '../events';
import * as karmaModule from '../../../karma/karma';
import { createSignedRequest, SIGNING_SECRET } from './signed-request';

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

  test.each([
    '<@U12345678> leaderboards',
    '<#C98765432|lost-hours> += 2',
    '<@U34567890> += 1`example`2',
    '<@U34567890> `example` ++',
    'Try `<@U34567890> ++`',
    '```\n<#C12345678|lost-hours> += 2\n```',
    '`hi <@U12345678>` and `hey guys`',
  ])('does not perform Slack or storage work for %s', async (text) => {
    await postMessage({ text });
    expect(options.storage.get).not.toHaveBeenCalled();
    expect(options.storage.set).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  function signedEvent(event: object, headers = {}) {
    return createSignedRequest(
      JSON.stringify({ type: 'event_callback', team_id: options.config.slackCommunityId, event }),
      headers,
    );
  }

  test.each([
    ['parent', undefined],
    ['sibling reply', '1712345600.000001'],
  ] as const)(
    'a repeat of the %s stays in history without a Slack lookup or reply',
    async (_, thread_ts) => {
      const handler = { ...options, storage: createMemoryStore() };
      const first = { ...message, thread_ts, text: '<https://example.org/quiz?utm_source=test>' };
      await handleSlackEvent(signedEvent(first), handler);
      const reply = {
        ...message,
        ts: '1712345679.000001',
        thread_ts: thread_ts ?? first.ts,
        text: '<https://example.org/quiz|Quiz>',
      };
      await handleSlackEvent(signedEvent(reply), handler);
      expect(fetchMock).not.toHaveBeenCalled();
      expect(handler.storage.entries).toHaveLength(2);
    },
  );

  test('a mixed reply only points to the link discussed elsewhere', async () => {
    const handler = { ...options, storage: createMemoryStore() };
    const parent = { ...message, text: '<https://example.org/quiz>' };
    const other = { ...message, channel: 'COTHER', text: '<https://example.org/?q=birds>' };
    await handleSlackEvent(signedEvent(parent), handler);
    await handleSlackEvent(signedEvent(other), handler);
    fetchMock.mockResolvedValueOnce(Response.json({ ok: true, messages: [other] }));
    await handleSlackEvent(
      signedEvent({
        ...message,
        ts: '1712345679.000001',
        thread_ts: parent.ts,
        text: [parent.text, '<https://example.org/?utm_source=x>', other.text].join(' '),
      }),
      handler,
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(JSON.parse(fetchMock.mock.calls[1]?.[1].body)).toMatchObject({
      thread_ts: parent.ts,
      text: expect.stringContaining('/archives/COTHER/p1712345678123456'),
    });
    expect(handler.storage.entries).toHaveLength(4);
  });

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

    fetchMock.mockResolvedValueOnce(
      Response.json({
        ok: true,
        messages: [{ ...event, ts: '1712345676.000001' }],
      }),
    );
    await handleSlackEvent(signedEvent({ ...event, ts: '1712345679.000001' }), withHistory);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1]?.[1].body).toContain('p1712345676000001');
  });

  test.each([
    { ts: '' },
    { user: 42 },
    { text: [] },
    { channel: null },
    { type: 'unsupported' },
    {
      type: 'link_shared',
      message_ts: '',
      links: [{ url: 'https://bsky.app/profile/did:plc:a/post/a' }],
    },
  ])('acknowledges an unusable event without running features (%j)', async (overrides) => {
    await dispatchMessage(overrides);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(options.storage.list).not.toHaveBeenCalled();
    expect(options.storage.set).not.toHaveBeenCalled();
  });

  test('ignores a deletion without the original message', async () => {
    await postMessage({ subtype: 'message_deleted' });
    expect(options.storage.set).not.toHaveBeenCalled();
    expect(options.storage.get).not.toHaveBeenCalled();
    expect(options.storage.delete).not.toHaveBeenCalled();
  });

  test.each([undefined, { text: 'edited', ts: '1712345677.000001' }])(
    'a deletion hides every link even with incomplete original data (%j)',
    async (previous_message) => {
      const handler = { ...options, storage: createMemoryStore() };
      const original = { ...message, text: '<https://example.org/a> <https://example.org/b>' };
      await handleSlackEvent(signedEvent(original), handler);
      await handleSlackEvent(
        signedEvent({
          type: 'message',
          subtype: 'message_deleted',
          channel: message.channel,
          ts: '1712345679.000000',
          deleted_ts: original.ts,
          previous_message,
        }),
        handler,
      );
      await handleSlackEvent(signedEvent({ ...original, channel: 'COTHER' }), handler);
      expect(fetchMock).not.toHaveBeenCalled();
      expect(handler.storage.entries).toHaveLength(5);
    },
  );

  test.each([
    ['missing', { ok: false, error: 'message_not_found' }],
    ['wrong channel', { ok: true, messages: [{ ...message, channel: 'CWRONG' }] }],
    ['empty history', { ok: true, messages: [], has_more: false }],
    ['partial history', { ok: true, messages: [], has_more: true }],
    [
      'another page',
      { ok: true, messages: [], has_more: false, response_metadata: { next_cursor: 'next' } },
    ],
    [
      'invalid cursor',
      { ok: true, messages: [], has_more: false, response_metadata: { next_cursor: 42 } },
    ],
    ['missing scope', { ok: false, error: 'missing_scope' }],
    ['wrong message', { ok: true, messages: [{ ...message, ts: '1712345610.000001' }] }],
    ['deleted', { ok: true, messages: [{ ...message, subtype: 'tombstone' }] }],
    ['edited', { ok: true, messages: [{ ...message, text: 'edited' }] }],
    ['malformed', { ok: true }],
  ])('keeps the new share and suppresses context (%s)', async (reason, result) => {
    const handler = {
      ...options,
      storage: createMemoryStore(),
      config: { ...options.config, features: { ...allFeatures, cleanLinks: false } },
    };
    await handleSlackEvent(signedEvent(message), handler);
    fetchMock.mockResolvedValueOnce(Response.json(result));
    await handleSlackEvent(signedEvent({ ...message, channel: 'COTHER' }), handler);
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      'https://slack.com/api/conversations.history?channel=C12345678&oldest=1712345678.123456&latest=1712345678.123456&inclusive=true&limit=1',
    ]);
    const markers = handler.storage.entries.filter(([key]) => key.startsWith('link:deleted:'));
    expect(markers).toHaveLength(['missing', 'empty history', 'deleted'].includes(reason) ? 1 : 0);
    expect(handler.storage.entries).toContainEqual([
      expect.any(String),
      expect.objectContaining({ channelId: 'COTHER' }),
      expect.anything(),
    ]);
  });

  test('checks each post once and links to the next live discussion after a missed deletion', async () => {
    const handler = { ...options, storage: createMemoryStore() };
    const first = {
      ...message,
      text: '<https://example.org/a> <https://example.org/b>',
      ts: '1712345676.000001',
    };
    const second = { ...first, ts: '1712345677.000001' };
    await handleSlackEvent(signedEvent(first), handler);
    await handleSlackEvent(signedEvent(second, { 'x-slack-retry-num': '1' }), handler);
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock
      .mockResolvedValueOnce(Response.json({ ok: false, error: 'message_not_found' }))
      .mockResolvedValueOnce(Response.json({ ok: true, messages: [second] }));
    await handleSlackEvent(signedEvent({ ...first, ts: message.ts }), handler);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls[2]?.[1].body).toContain('p1712345677000001');
    expect(fetchMock.mock.calls[2]?.[1].body).not.toContain('p1712345676000001');
    expect(handler.storage.entries.filter(([key]) => key.startsWith('link:deleted:'))).toHaveLength(
      1,
    );
  });

  test('a rate limit leaves the original eligible for a later check', async () => {
    const handler = { ...options, storage: createMemoryStore() };
    const original = { ...message, text: '<https://example.org/a>', ts: '1712345676.000001' };
    await handleSlackEvent(signedEvent(original), handler);
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 429 }));
    await handleSlackEvent(signedEvent({ ...original, ts: '1712345677.000001' }), handler);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    fetchMock.mockResolvedValueOnce(Response.json({ ok: true, messages: [original] }));
    await handleSlackEvent(signedEvent({ ...original, ts: message.ts }), handler);
    expect(fetchMock.mock.calls[2]?.[1].body).toContain('p1712345676000001');
  });

  test('a thread parent with the same URL cannot stand in for a deleted reply', async () => {
    const handler = { ...options, storage: createMemoryStore() };
    const reply = { ...message, text: '<https://example.org/a>', thread_ts: '1712345600.000001' };
    await handleSlackEvent(signedEvent(reply), handler);
    fetchMock.mockResolvedValueOnce(
      Response.json({
        ok: true,
        messages: [{ ts: reply.thread_ts, text: reply.text }],
        has_more: false,
      }),
    );
    await handleSlackEvent(
      signedEvent({ ...message, channel: 'COTHER', text: reply.text }),
      handler,
    );
    expect(fetchMock.mock.calls.map(([url]) => new URL(url).pathname)).toEqual([
      '/api/conversations.replies',
    ]);
    expect(handler.storage.entries.some(([key]) => key.startsWith('link:deleted:'))).toBe(true);
  });

  test('honors deletions even without a Slack API token', async () => {
    const deletion = signedEvent({
      type: 'message',
      channel: message.channel,
      subtype: 'message_deleted',
      previous_message: message,
    });
    const response = await handleSlackEvent(deletion, {
      ...options,
      config: { ...options.config, slackApiToken: undefined },
    });
    expect(response.status).toBe(200);
    expect(options.storage.set).toHaveBeenCalledWith(
      expect.stringMatching(/^link:deleted:[a-f0-9]{64}$/),
      true,
      expect.objectContaining({ expirationTtl: 604800 }),
    );
    expect(fetchMock).not.toHaveBeenCalled();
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
    expect(linkStorage.entries[0]?.[0]).toMatch(/^link:deleted:[a-f0-9]{64}$/);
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

  test('correlates a rate limit with the completed callback when the event ID is missing', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    fetchMock.mockResolvedValueOnce(new Response('private response', { status: 429 }));
    await handleSlackEvent(signedEvent(message, { 'x-slack-retry-reason': 'http_timeout' }), {
      ...options,
      logger: new CloudflareLogger('test'),
    });
    const lines = log.mock.calls.map(([line]) => JSON.parse(line));
    const id = lines[0].eventId;
    expect(id).toEqual(expect.any(String));
    expect(lines).toContainEqual(
      expect.objectContaining({ eventId: id, retryReason: 'http_timeout' }),
    );
    expect(lines).toContainEqual(
      expect.objectContaining({
        eventId: id,
        status: 429,
        message: 'Failed to send auto-response',
      }),
    );
    expect(lines).toContainEqual(
      expect.objectContaining({
        eventId: id,
        message: 'Finished Slack event processing',
        durationMs: expect.any(Number),
      }),
    );
    expect(JSON.stringify(lines)).not.toContain('private response');
  });

  test.each([
    ['conversations.setTopic', 'uncertain'],
    ['conversations.setPurpose', 'partial'],
  ])('keeps HTTP diagnostics when %s fails during a lost-hours update', async (method, outcome) => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    fetchMock.mockImplementation(async (url: string) => {
      if (url.endsWith(method)) return new Response('private response', { status: 503 });
      return Response.json({
        ok: true,
        channel: { topic: { value: 'Cumulatively, 2 hours lost' } },
      });
    });
    await handleSlackEvent(signedEvent({ ...message, text: '<#C12345678> +1' }), {
      ...options,
      config: { ...options.config, lostHoursChannelId: message.channel },
      logger: new CloudflareLogger('test'),
    });
    const lines = log.mock.calls.map(([line]) => JSON.parse(line));
    expect(lines).toContainEqual(
      expect.objectContaining({ status: 503, errorType: 'SlackHttpError' }),
    );
    expect(lines).toContainEqual(expect.objectContaining({ outcome }));
    expect(JSON.stringify(lines)).not.toContain('private response');
  });

  test('drops arbitrary strings even under recognized diagnostic keys', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    new CloudflareLogger('test').info('Metrics', {
      status: 'private-status',
      retryReason: 'private-error',
      linkCount: 'private-url',
      durationMs: 5,
    });
    expect(JSON.stringify(log.mock.calls)).not.toContain('private-');
    expect(JSON.parse(log.mock.calls[0]?.[0])).toMatchObject({ durationMs: 5 });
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
    fetchMock.mockResolvedValueOnce(
      Response.json({
        ok: true,
        messages: [
          { ts: '1712345600.000001', text: 'Parent' },
          { text: share.text, ts: '1712345610.000001', thread_ts: '1712345600.000001' },
        ],
      }),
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
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      'https://slack.com/api/conversations.replies?channel=C12345678&oldest=1712345610.000001&latest=1712345610.000001&inclusive=true&limit=2&ts=1712345600.000001',
    );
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

  test.each([
    { bot_id: 'B123' },
    { bot_profile: { id: 'B123' } },
    { subtype: 'bot_message' },
    { user: options.config.slackBotId },
  ])('ignores bot messages %j', async (overrides) => {
    await dispatchMessage(overrides);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(options.storage.get).not.toHaveBeenCalled();
    expect(options.storage.set).not.toHaveBeenCalled();
  });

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

      expect(options.logger.info).toHaveBeenCalledWith('Lost-hours command completed', {
        outcome: 'uncertain',
      });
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

  test('reacts to a self-award even if Slack rejects the teammate’s karma reply', async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ ok: false, error: 'ratelimited' }));
    await dispatchMessage({ text: `<@U34567890> ++ and <@${message.user}> ++` });
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      'https://slack.com/api/chat.postMessage',
      'https://slack.com/api/reactions.add',
    ]);
    expect(JSON.parse(fetchMock.mock.calls[0]?.[1].body).text).toContain('<@U34567890>');
    expect(JSON.parse(fetchMock.mock.calls[1]?.[1].body)).toEqual({
      name: 'blob-lol',
      timestamp: message.ts,
      channel: message.channel,
    });
  });

  test('preserves karma reply placement', async () => {
    const text = '<@U34567890> ++';
    await dispatchMessage({ text });
    await dispatchMessage({ text, thread_ts: '1700000000.123456' });
    const replies = fetchMock.mock.calls.map(([, request]) => JSON.parse(request.body));
    expect(replies).toHaveLength(2);
    expect(replies[0]).not.toHaveProperty('thread_ts');
    expect(replies[1].thread_ts).toBe('1700000000.123456');
  });

  test('a labeled bot mention gets a threaded greeting even when the wave fails', async () => {
    fetchMock.mockRejectedValueOnce(new Error('offline'));
    await dispatchMessage({ text: 'hello <@U12345678|camille>' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0]?.[0]).toBe('https://slack.com/api/reactions.add');
    expect(JSON.parse(fetchMock.mock.calls[0]?.[1].body)).toEqual({
      name: 'wave',
      channel: message.channel,
      timestamp: message.ts,
    });
    expect(JSON.parse(fetchMock.mock.calls[1]?.[1].body)).toMatchObject({
      thread_ts: message.ts,
      text: expect.stringContaining('back at you <@' + message.user + '>'),
    });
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

  test('resolves a repeated Bluesky link once and sends the preview to the original message', async () => {
    const url = 'https://bsky.app/profile/example.org/post/abc?ref=share';
    fetchMock
      .mockResolvedValueOnce(Response.json({ did: 'did:plc:example' }))
      .mockResolvedValueOnce(
        Response.json({
          thread: {
            post: {
              author: { handle: 'example.org' },
              record: { text: 'Hello', createdAt: '2026-01-01T00:00:00Z' },
            },
          },
        }),
      );
    const response = await handleSlackEvent(
      signedEvent({
        type: 'link_shared',
        channel: message.channel,
        message_ts: message.ts,
        links: [
          null,
          { url: 42 },
          { url: 'https://example.org/profile/example.org/post/abc' },
          { url: 'ftp://bsky.app/profile/example.org/post/abc' },
          { url: 'https://someone@bsky.app/profile/example.org/post/abc' },
          { url: 'https://bsky.app/profile/example.org/post/abc/extra' },
          { url },
          { url },
        ],
      }),
      options,
    );
    expect(response.status).toBe(200);
    expect(fetchMock.mock.calls.map(([target]) => target)).toEqual([
      'https://public.api.bsky.app/xrpc/com.atproto.identity.resolveHandle?handle=example.org',
      'https://public.api.bsky.app/xrpc/app.bsky.feed.getPostThread?uri=at%3A%2F%2Fdid%3Aplc%3Aexample%2Fapp.bsky.feed.post%2Fabc&depth=0',
      'https://slack.com/api/chat.unfurl',
    ]);
    expect(JSON.parse(fetchMock.mock.calls[2]?.[1].body)).toEqual({
      channel: message.channel,
      ts: message.ts,
      unfurls: {
        [url]: expect.objectContaining({
          author_name: '@example.org',
          text: 'Hello\n\n<' + url + '|View on Bluesky>',
        }),
      },
    });
  });

  test.each([
    { kind: 'missing DID', profile: 'example.org', data: {} },
    {
      kind: 'blocked post',
      profile: 'did:plc:a',
      data: { thread: { $type: 'app.bsky.feed.defs#blockedPost' } },
    },
    {
      kind: 'invalid text',
      profile: 'did:plc:a',
      data: {
        thread: {
          post: {
            author: { handle: 'example.org' },
            record: { text: 42, createdAt: '2026-01-01T00:00:00Z' },
          },
        },
      },
    },
  ])('skips a Bluesky preview with $kind', async ({ profile, data }) => {
    fetchMock.mockResolvedValueOnce(Response.json(data));
    await dispatchMessage({
      type: 'link_shared',
      message_ts: message.ts,
      links: [{ url: 'https://bsky.app/profile/' + profile + '/post/abc' }],
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toMatch(/^https:\/\/public\.api\.bsky\.app\//);
  });

  test.each([true, false])('finds a prior clean share with cleanLinks=%s', async (cleanLinks) => {
    const handler = {
      ...options,
      storage: createMemoryStore(),
      config: { ...options.config, features: { ...allFeatures, cleanLinks } },
    };
    const first = { ...message, text: '<https://youtu.be/abc?t=45>' };
    fetchMock.mockImplementation(async (url: string) =>
      Response.json(
        url.includes('conversations.history?') ? { ok: true, messages: [first] } : { ok: true },
      ),
    );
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
    const replies = fetchMock.mock.calls
      .filter(([, init]) => init.body)
      .map(([, init]) => JSON.parse(init.body).text);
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

  test('uses singular wording for duplicate links with history and language guidance off', async () => {
    await dispatchMessage(
      { text: `Hey guys, ${message.text} <https://x.com/user/status/1?s=20>` },
      { linkTracking: false, inclusiveLanguage: false },
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.parse(fetchMock.mock.calls[0]?.[1].body).text).toBe(
      "Here's a link with tracking parameters removed.\n<https://x.com/user/status/1>",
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
      text: "Here's a link with tracking parameters removed.\n<https://x.com/user/status/1>",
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
    expect(reply.text.split('\n').slice(-3)).toEqual([
      'Here are the links with tracking parameters removed.',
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
