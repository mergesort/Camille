import { handleSlackEvent } from '../events';

describe('clean link replies', () => {
  const options = {
    config: {
      apiHost: 'https://example.com',
      slackApiToken: 'test-token',
      slackBotId: 'U12345678',
      slackCommunityId: 'T12345678',
    },
    logger: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() },
    storage: { get: jest.fn().mockResolvedValue(null), set: jest.fn(), delete: jest.fn() },
  };
  const message = {
    type: 'message',
    user: 'U23456789',
    channel: 'C12345678',
    ts: '1712345678.123456',
    text: '<https://x.com/user/status/1?a=abc>',
  };

  async function dispatchMessage(overrides = {}) {
    const request = new Request('https://example.com/slack/events', {
      method: 'POST',
      body: JSON.stringify({ event: { ...message, ...overrides } }),
    });
    await handleSlackEvent(request, options);
  }

  async function postMessage(overrides = {}) {
    await dispatchMessage(overrides);
    expect(options.logger.error).not.toHaveBeenCalled();
  }

  const fetchMock = jest.fn();
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(global, 'fetch').mockImplementation(fetchMock);
    fetchMock.mockResolvedValue(new Response('{"ok":true}'));
  });

  afterEach(() => jest.restoreAllMocks());

  test('starts a thread without previews and continues to track the original link', async () => {
    await postMessage();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe('https://slack.com/api/chat.postMessage');
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      channel: message.channel,
      thread_ts: message.ts,
      text: 'I removed the known tracking parameters.\n<https://x.com/user/status/1>',
      unfurl_links: false,
      unfurl_media: false,
    });
    expect(options.storage.set).toHaveBeenCalledWith(
      expect.stringMatching(/^link:/),
      expect.objectContaining({ url: 'https://x.com/user/status/1?a=abc' }),
      expect.anything(),
    );
  });

  test.each([
    ['rate limited', new Response('rate limited', { status: 429 })],
    ['not_in_channel', new Response('{"ok":false,"error":"not_in_channel"}')],
  ])('logs %s and still tracks the original link', async (reason, response) => {
    fetchMock.mockResolvedValueOnce(response);
    await dispatchMessage();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(options.logger.error).toHaveBeenCalledWith(
      'Failed to send auto-response',
      expect.objectContaining({ message: expect.stringContaining(reason) }),
    );
    expect(options.logger.debug).not.toHaveBeenCalledWith('Sent auto-response', expect.anything());
    expect(options.storage.set).toHaveBeenCalledWith(
      expect.stringMatching(/^link:/),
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
      expect.stringMatching(/^link:/),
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
    const reply = JSON.parse(fetchMock.mock.calls[0][1].body);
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
