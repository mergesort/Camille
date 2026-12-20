import { beforeEach, describe, expect, test, vi, type Mocked } from 'vitest';
import { createMemoryStore } from './test-store';
import { processMessageLinks, processMessageDeletion } from '../links';
import { createMockStore } from '../../shared/storage/tests/mock-store';
import type { Logger } from '../../shared/logging/logger';

const liveSource = { readSource: async (share: { url: string }) => '<' + share.url + '>' };

let mockKVStore: ReturnType<typeof createMockStore>;

// Mock Logger
const mockLogger: Mocked<Logger> = {
  debug: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
};

const sender = { ts: '123456789.123456', channel: 'C12345', user: 'U12345' };

describe('Link Tracking', () => {
  beforeEach(() => {
    mockKVStore = createMockStore();
    vi.spyOn(Date, 'now').mockReturnValue(123456790000);
  });

  describe('processMessageLinks', () => {
    test.each([
      { deleted: true, writes: 0 },
      { deleted: false, writes: 1 },
    ])(
      'a failed history listing still respects the message marker (deleted=$deleted)',
      async ({ deleted, writes }) => {
        const message = {
          text: '<https://example.com/docs>',
          ...sender,
        };
        mockKVStore.list.mockRejectedValue(new Error('history unavailable'));
        mockKVStore.get.mockImplementation(async (key: string) =>
          deleted && key.startsWith('link:deleted:') ? true : null,
        );
        const result = await processMessageLinks(message, mockKVStore, mockLogger, liveSource);
        expect(result.response).toBeUndefined();
        expect(mockKVStore.set).toHaveBeenCalledTimes(writes);
      },
    );

    test('skips the share when its deletion status is unavailable', async () => {
      mockKVStore.get.mockImplementation(async (key: string) => {
        if (key.startsWith('link:deleted:')) throw new Error('marker unavailable');
        return null;
      });
      const result = await processMessageLinks(
        {
          text: '<https://example.com/docs>',
          ...sender,
        },
        mockKVStore,
        mockLogger,
        liveSource,
      );
      expect(result.response).toBeUndefined();
      expect(mockKVStore.set).not.toHaveBeenCalled();
    });

    test('should detect links in messages', async () => {
      // No previous links

      const message = {
        text: 'Check out <https://example.com/docs> and <http://google.com/search>',
        ...sender,
      };

      const result = await processMessageLinks(message, mockKVStore, mockLogger, liveSource);

      expect(result.linksFound).toHaveLength(2);
      expect(result.linksFound).toContain('https://example.com/docs');
      expect(result.linksFound).toContain('http://google.com/search');
      expect(result.response).toBeUndefined();

      // Verify storage was called for both links
      expect(mockKVStore.set).toHaveBeenCalledTimes(2);
    });

    test('should store normalized URL variants only once per message', async () => {
      const result = await processMessageLinks(
        {
          text: '<http://example.com/docs> <https://www.example.com/docs>',
          ...sender,
        },
        mockKVStore,
        mockLogger,
        liveSource,
      );

      expect(result.linksFound).toHaveLength(2);
      expect(mockKVStore.set).toHaveBeenCalledTimes(1);
    });

    const original = {
      text: '<https://example-site.com/article>',
      ts: '123456788.111111',
      channel: 'C12345',
      user: 'U54321',
    };
    const reshare = { ...original, ts: '123456789.123456', user: 'U12345' };

    test('tracked and cleaned variants share a single record and deletion marker', async () => {
      const storage = createMemoryStore();
      const tracked = '<https://youtu.be/abc?si=abc&amp;t=45|Watch>';
      const clean = '<https://youtu.be/abc?t=45>';
      await processMessageLinks(
        { ...original, text: tracked + ' ' + clean },
        storage,
        mockLogger,
        liveSource,
      );
      await processMessageLinks({ ...original, text: tracked }, storage, mockLogger, liveSource);
      expect(storage.entries).toHaveLength(1);
      await processMessageDeletion(original, storage, mockLogger);
      await processMessageLinks({ ...original, text: tracked }, storage, mockLogger, liveSource);
      expect(storage.entries).toHaveLength(2);
      const result = await processMessageLinks(
        { ...reshare, text: tracked },
        storage,
        mockLogger,
        liveSource,
      );
      expect(result.response).toBeUndefined();
    });

    test.each([
      ['youtu.be/abc?t=45', 'youtu.be/abc?t=46'],
      ['example.com:8443/docs', 'example.com/docs'],
      ['example.com/search?s=foo', 'example.com/search?s=bar'],
      ['instagram.com/p/post?igsh=abc&img_index=1', 'instagram.com/p/post?igsh=abc&img_index=2'],
    ])('keeps distinct destinations separate for %s and %s', async (a, b) => {
      const storage = createMemoryStore();
      await processMessageLinks(
        { ...original, text: '<https://' + a + '>' },
        storage,
        mockLogger,
        liveSource,
      );
      const result = await processMessageLinks(
        { ...reshare, text: '<https://' + b + '>' },
        storage,
        mockLogger,
        liveSource,
      );
      expect(result.response).toBeUndefined();
      expect(storage.entries).toHaveLength(2);
    });

    test('keeps the entire Slack target distinct from a shorter URL', async () => {
      const storage = createMemoryStore();
      const url = "https://example.org/docs/it's-here";
      const first = await processMessageLinks(
        { ...original, text: `<${url}|Read>` },
        storage,
        mockLogger,
        liveSource,
      );
      expect(first.linksFound).toEqual([url]);
      const shorter = await processMessageLinks(
        { ...reshare, text: '<https://example.org/docs/it>' },
        storage,
        mockLogger,
        liveSource,
      );
      expect(shorter.response).toBeUndefined();
    });

    test('a repeated delivery does not write or reply twice', async () => {
      const storage = createMemoryStore();
      await processMessageLinks(original, storage, mockLogger, liveSource);
      const retry = await processMessageLinks(original, storage, mockLogger, liveSource);
      expect(retry.response).toBeUndefined();
      expect(storage.entries).toHaveLength(1);
    });

    test('a Slack retry records a missing share without sending context', async () => {
      const storage = createMemoryStore();
      await processMessageLinks(original, storage, mockLogger, liveSource);
      const result = await processMessageLinks(reshare, storage, mockLogger, {
        ...liveSource,
        suppressContextResponse: true,
      });
      expect(result.response).toBeUndefined();
      expect(storage.entries).toHaveLength(2);
    });

    test('concurrent deliveries produce one context reply and one new share', async () => {
      const storage = createMemoryStore();
      await processMessageLinks(original, storage, mockLogger, liveSource);
      const results = await Promise.all([
        processMessageLinks(reshare, storage, mockLogger, liveSource),
        processMessageLinks(reshare, storage, mockLogger, liveSource),
      ]);
      expect(results.filter((result) => result.response)).toHaveLength(1);
      expect(storage.entries).toHaveLength(2);
    });

    test('bounds Slack reads when many old shares no longer contain the link', async () => {
      const storage = createMemoryStore();
      const readSource = vi.fn(async () => 'edited');
      for (let i = 0; i < 5; i++) {
        await processMessageLinks({ ...original, channel: 'C' + i }, storage, mockLogger, {
          readSource,
          suppressContextResponse: true,
        });
      }
      const result = await processMessageLinks(reshare, storage, mockLogger, { readSource });
      expect(readSource).toHaveBeenCalledTimes(3);
      expect(result.response).toBeUndefined();
      expect(storage.entries).toHaveLength(6);
    });

    test('a late delivery cannot recreate a deleted share', async () => {
      const storage = createMemoryStore();
      await processMessageDeletion(original, storage, mockLogger);
      const result = await processMessageLinks(original, storage, mockLogger, liveSource);
      expect(result.response).toBeUndefined();
      expect(storage.entries).toHaveLength(1);
    });

    test.each([
      ['another user a second later', reshare],
      ['the same user', { ...reshare, user: original.user }],
      ['a URL variant', { ...reshare, text: '<http://www.example-site.com/article>' }],
    ] as const)('links to the original discussion for a reshare by %s', async (_, message) => {
      const storage = createMemoryStore();
      await processMessageLinks(original, storage, mockLogger, liveSource);
      const result = await processMessageLinks(message, storage, mockLogger, liveSource);
      expect(result.linksFound).toHaveLength(1);
      expect(result.response).toContain(
        '<https://slack.com/archives/C12345/p123456788111111|this message> in this channel',
      );
      expect(storage.entries).toHaveLength(2);
    });

    test.each([
      ['a top-level post', {}, 'this channel'],
      ['another thread', { thread_ts: '123456781.000000' }, 'this channel'],
      [
        'the same thread timestamp in another channel',
        { channel: 'C99999', thread_ts: '123456780.000000' },
        '<#C12345>',
      ],
    ] as const)('links back to a threaded share from %s', async (_, destination, location) => {
      const storage = createMemoryStore();
      await processMessageLinks(
        { ...original, thread_ts: '123456780.000000' },
        storage,
        mockLogger,
        liveSource,
      );
      const result = await processMessageLinks(
        { ...reshare, ...destination },
        storage,
        mockLogger,
        liveSource,
      );
      expect(result.response).toBe(
        ':camille-hi-there: That link is also being discussed in <https://slack.com/archives/C12345/p123456788111111?thread_ts=123456780.000000&cid=C12345|this message> in ' +
          location,
      );
    });

    test('finds another discussion even when the current thread’s deletion marker is unavailable', async () => {
      const storage = createMemoryStore();
      await processMessageLinks(original, storage, mockLogger, liveSource);
      // Simulate a failure for the original post only. Other messages are readable.
      await processMessageDeletion(original, mockKVStore, mockLogger);
      const unavailable = mockKVStore.set.mock.calls[0]?.[0];
      const get = storage.get;
      storage.get = async <T>(key: string) => {
        if (key === unavailable) throw new Error('Marker unavailable');
        return get<T>(key);
      };
      const other = { ...original, channel: 'COTHER', ts: '123456788.222222' };
      await processMessageLinks(other, storage, mockLogger, {
        ...liveSource,
        suppressContextResponse: true,
      });
      const readSource = vi.fn(async () => original.text);
      const result = await processMessageLinks(
        { ...reshare, thread_ts: original.ts },
        storage,
        mockLogger,
        { readSource },
      );
      expect(readSource).toHaveBeenCalledTimes(1);
      expect(result.response).toContain('/archives/COTHER/p123456788222222');
    });

    test('matches a homepage section only with the same section', async () => {
      const storage = createMemoryStore();
      await processMessageLinks(
        { ...original, text: '<https://example.org/#news>' },
        storage,
        mockLogger,
        liveSource,
      );
      const different = await processMessageLinks(
        { ...reshare, text: '<https://example.org/#faq>' },
        storage,
        mockLogger,
        liveSource,
      );
      expect(different.response).toBeUndefined();
      const same = await processMessageLinks(
        { ...reshare, channel: 'COTHER', text: '<https://example.org/?utm_source=x#news>' },
        storage,
        mockLogger,
        liveSource,
      );
      expect(same.response).toContain('p123456788111111');
    });

    test.each(['apple.com.example.org/docs', 'youtube.com/watch?v=dQw4w9WgXcQextra'])(
      'shows context for an allowlist lookalike %s',
      async (path) => {
        const storage = createMemoryStore();
        const text = '<https://' + path + '>';
        await processMessageLinks({ ...original, text }, storage, mockLogger, liveSource);
        const result = await processMessageLinks(
          { ...reshare, text },
          storage,
          mockLogger,
          liveSource,
        );
        expect(result.response).toContain('123456788111111');
      },
    );

    test.each(['https://apple.com/iphone', 'https://www.youtube.com/watch?list=abc&v=dQw4w9WgXcQ'])(
      'stores %s without looking up or sending context',
      async (url) => {
        const storage = createMemoryStore();
        const list = vi.spyOn(storage, 'list');
        const text = '<' + url + '>';
        await processMessageLinks({ ...original, text }, storage, mockLogger, liveSource);
        const result = await processMessageLinks(
          { ...reshare, text },
          storage,
          mockLogger,
          liveSource,
        );
        expect(result.linksFound).toEqual([url]);
        expect(result.response).toBeUndefined();
        expect(storage.entries).toHaveLength(2);
        expect(list).not.toHaveBeenCalled();
      },
    );

    describe('Link Extraction', () => {
      test.each([
        { text: '<@U12345> += 11.4 and <@U67890> -= 2.6', expected: [] },
        { text: 'This release is version 24.07.26 and will be deployed tomorrow', expected: [] },
        { text: 'The server IP is 192.168.0.1 and the alternate is 10.0.0.1', expected: [] },
        { text: 'We just upgraded to version 11.4.0 from 10.3.2', expected: [] },
        {
          text: 'Visit <http://123.io/path> and <https://456.com/path> for more information',
          expected: ['http://123.io/path', 'https://456.com/path'],
        },
        {
          text: 'Check out <https://plinky.ai/docs> and <https://redpanda.club/news> and my website at <http://example.xyz/about>',
          expected: [
            'https://plinky.ai/docs',
            'https://redpanda.club/news',
            'http://example.xyz/about',
          ],
        },
        {
          text: 'Sites to check: <https://gov.uk/services>, <http://123.music.jp/news>, and <https://web3.foundation/about>',
          expected: [
            'https://gov.uk/services',
            'http://123.music.jp/news',
            'https://web3.foundation/about',
          ],
        },
        { text: '<@U12345> += 24.7.0.26 and a real IP address is 192.168.1.1', expected: [] },
        {
          text: '<@U12345> += 11.4 points for sharing <https://github.com/mergesort> and <@U67890> -= 2.6',
          expected: ['https://github.com/mergesort'],
        },
        {
          text: 'I want to show you `<https://github.com/mergesort/Camille>` so you can look at the code',
          expected: [],
        },
        {
          text: 'Check this example code:\n```\nURL(string: <https://github.com/mergesort/Camille>)!\n```\nLooks good?',
          expected: [],
        },
        {
          text: 'Use a ` character\n```\n<https://github.com/mergesort/Camille>\n```',
          expected: [],
        },
        {
          text: 'Check the docs at <https://github.com/mergesort/Camille> and here\'s some example code: `let url = "<https://example.com/docs>"`',
          expected: ['https://github.com/mergesort/Camille'],
        },
        {
          text: 'Real link: <https://github.com/mergesort> and code examples: `<https://example.com/docs>` and ```\nvar url = "<https://test.com>";\n```',
          expected: ['https://github.com/mergesort'],
        },
        {
          text: 'Check out <https://example.com/docs|Example Site> and <https://github.com/mergesort>',
          expected: ['https://example.com/docs', 'https://github.com/mergesort'],
        },
        {
          text: 'Hey <@U12345> check <#C12345> channel and see <https://example.com/docs>',
          expected: ['https://example.com/docs'],
        },
        { text: 'I love using <sky.app> and <bsky.app> for social media', expected: [] },
        {
          text: 'Check out <sky.app> but also mentioned bsky.app and <https://github.com/mergesort>',
          expected: ['https://github.com/mergesort'],
        },
        {
          text: 'Simple domains: <aol.com> and <sky.app> but URLs with paths: <aol.com/123> and <bsky.app/profile/user>',
          expected: ['aol.com/123', 'bsky.app/profile/user'],
        },
        { text: 'hello.app', expected: [] },
        { text: '<hello.app>', expected: [] },
        { text: '<hello.io>', expected: [] },
        { text: '<mysite.dev>', expected: [] },
        { text: '<example.com>', expected: [] },
        { text: '<test123.org>', expected: [] },
        { text: '<simple.net>', expected: [] },
        { text: '<my-app.com>', expected: [] },
        { text: '<cool-site.io>', expected: [] },
        { text: '<hello.app|Hello App>', expected: [] },
        { text: '<https://hello.app>', expected: [] },
        { text: '<http://hello.app>', expected: [] },
        { text: '<hello.app/path>', expected: ['hello.app/path'] },
        { text: '<hello.app/docs/api>', expected: ['hello.app/docs/api'] },
        { text: '<simple.com/user/repo>', expected: ['simple.com/user/repo'] },
        { text: '<api.hello.app>', expected: [] },
        { text: '<docs.example.com>', expected: [] },
        { text: '<mail.google.com>', expected: [] },
        { text: '<example.com:8080>', expected: [] },
        { text: '<api.service.com:9000>', expected: [] },
        { text: '<hello.app?ref=123>', expected: ['hello.app?ref=123'] },
        { text: '<example.com?utm_source=slack>', expected: [] },
        { text: '<https://www.youtube.com/?si=x&amp;feature=share|Home>', expected: [] },
        {
          text: '<https://example.com/?utm_source=a&amp;q=birds>',
          expected: ['https://example.com/?utm_source=a&amp;q=birds'],
        },
        { text: '<hello.app#section>', expected: ['hello.app#section'] },
        { text: '<docs.com#getting-started>', expected: ['docs.com#getting-started'] },
        { text: '<hello.app/>', expected: [] },
        { text: '<hello.app//>', expected: [] },
        { text: '<www.hello.app>', expected: [] },
      ])('extracts only shared URLs from $text', async ({ text, expected }) => {
        const result = await processMessageLinks(
          { ...sender, text },
          mockKVStore,
          mockLogger,
          liveSource,
        );
        expect(result.linksFound).toEqual(expected);
        expect(result.response).toBeUndefined();
        expect(mockKVStore.set).toHaveBeenCalledTimes(expected.length);
      });

      test('stores the original URL with its author, channel and expiration', async () => {
        const message = {
          text: 'Check out <https://www.phoronix.com/news/Apple-Touch-Bar-Display-Linux>',
          ...sender,
        };

        const result = await processMessageLinks(message, mockKVStore, mockLogger, liveSource);

        // Should detect the Phoronix URL
        expect(result.linksFound).toHaveLength(1);
        expect(result.linksFound).toContain(
          'https://www.phoronix.com/news/Apple-Touch-Bar-Display-Linux',
        );
        expect(result.response).toBeUndefined(); // No previous link, so no response

        // Verify storage was called to save the link
        expect(mockKVStore.set).toHaveBeenCalledWith(
          expect.stringMatching(/^link:[a-f0-9]{64}:.*:1-share$/),
          expect.objectContaining({
            url: 'https://www.phoronix.com/news/Apple-Touch-Bar-Display-Linux',
            channelId: 'C12345',
            userId: 'U12345',
          }),
          expect.objectContaining({
            expiration: expect.any(Number),
          }),
        );
      });
    });
  });

  describe('processMessageDeletion', () => {
    const message = {
      channel: 'C12345',
      ts: '123456789.123456',
      text: '<https://example.com/a> <https://example.com/b>',
    };

    test('reports a failed deletion write', async () => {
      mockKVStore.set.mockRejectedValueOnce(new Error('KV unavailable'));
      await processMessageDeletion(message, mockKVStore, mockLogger);
      expect(mockLogger.error).toHaveBeenCalledTimes(1);
    });
  });
});
