import { processMessageLinks, processMessageDeletion } from '../links';
import type { KVStore } from '../../shared/storage/kv-store';
import type { Logger } from '../../shared/logging/logger';

// Mock KV Store
const mockKVStore: jest.Mocked<KVStore> = {
  get: jest.fn(),
  list: jest.fn(),
  set: jest.fn(),
  delete: jest.fn(),
};

// Mock Logger
const mockLogger: jest.Mocked<Logger> = {
  debug: jest.fn(),
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
};

describe('Link Tracking', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    jest.spyOn(Date, 'now').mockReturnValue(123456790000);
    mockKVStore.list.mockResolvedValue({ keys: [], listComplete: true });
  });

  afterEach(() => jest.restoreAllMocks());

  describe('processMessageLinks', () => {
    test.each([
      { deleted: true, writes: 0 },
      { deleted: false, writes: 1 },
    ])(
      'a failed history listing still respects the message marker (deleted=$deleted)',
      async ({ deleted, writes }) => {
        const message = {
          text: '<https://example.com/docs>',
          ts: '123456789.123456',
          channel: 'C12345',
          user: 'U12345',
        };
        mockKVStore.list.mockRejectedValue(new Error('history unavailable'));
        mockKVStore.get.mockImplementation(async (key) =>
          deleted && key.endsWith(':0-deleted') ? true : null,
        );
        const result = await processMessageLinks(message, mockKVStore, mockLogger);
        expect(result.response).toBeUndefined();
        expect(mockKVStore.set).toHaveBeenCalledTimes(writes);
      },
    );

    test('skips the share when its deletion status is unavailable', async () => {
      mockKVStore.get.mockImplementation(async (key) => {
        if (key.endsWith(':0-deleted')) throw new Error('marker unavailable');
        return null;
      });
      const result = await processMessageLinks(
        {
          text: '<https://example.com/docs>',
          ts: '123456789.123456',
          channel: 'C12345',
          user: 'U12345',
        },
        mockKVStore,
        mockLogger,
      );
      expect(result.response).toBeUndefined();
      expect(mockKVStore.set).not.toHaveBeenCalled();
    });

    test('should detect links in messages', async () => {
      // No previous links
      mockKVStore.get.mockResolvedValue(null);

      const message = {
        text: 'Check out <https://example.com/docs> and <http://google.com/search>',
        ts: '123456789.123456',
        channel: 'C12345',
        user: 'U12345',
      };

      const result = await processMessageLinks(message, mockKVStore, mockLogger);

      expect(result.linksFound).toHaveLength(2);
      expect(result.linksFound).toContain('https://example.com/docs');
      expect(result.linksFound).toContain('http://google.com/search');
      expect(result.response).toBeUndefined();

      // Verify storage was called for both links
      expect(mockKVStore.set).toHaveBeenCalledTimes(2);
    });

    test('should store normalized URL variants only once per message', async () => {
      mockKVStore.get.mockResolvedValue(null);

      const result = await processMessageLinks(
        {
          text: '<http://example.com/docs> <https://www.example.com/docs>',
          ts: '123456789.123456',
          channel: 'C12345',
          user: 'U12345',
        },
        mockKVStore,
        mockLogger,
      );

      expect(result.linksFound).toHaveLength(2);
      expect(mockKVStore.set).toHaveBeenCalledTimes(1);
    });

    test('should treat a retry of the same message as idempotent', async () => {
      const currentShare = {
        url: 'https://example-site.com/article',
        channelId: 'C12345',
        messageId: '123456789.123456',
        userId: 'U12345',
        timestamp: '2023-03-01T12:00:00.000Z',
      };
      mockKVStore.list.mockResolvedValue({
        keys: ['link-entry:canonical:1-share'],
        listComplete: true,
      });
      mockKVStore.get.mockImplementation(async (key: string) =>
        key.startsWith('link-entry:') ? currentShare : null,
      );

      const result = await processMessageLinks(
        {
          text: 'Check out <https://example-site.com/article>',
          ts: currentShare.messageId,
          channel: currentShare.channelId,
          user: currentShare.userId,
        },
        mockKVStore,
        mockLogger,
      );

      expect(result.response).toBeUndefined();
      expect(mockKVStore.set).not.toHaveBeenCalled();
    });

    test('should suppress link context on a Slack retry', async () => {
      const previousLink = {
        url: 'https://example-site.com/article',
        channelId: 'C12345',
        messageId: '111111111.111111',
        userId: 'U54321',
        timestamp: '2023-03-01T12:00:00.000Z',
      };
      mockKVStore.get.mockImplementation(async (key: string) =>
        key.includes('example-site.com') ? previousLink : null,
      );

      const result = await processMessageLinks(
        {
          text: 'Check out <https://example-site.com/article>',
          ts: '123456789.123456',
          channel: 'C12345',
          user: 'U12345',
        },
        mockKVStore,
        mockLogger,
        { suppressContextResponse: true },
      );

      expect(result.response).toBeUndefined();
      expect(mockKVStore.set).toHaveBeenCalledTimes(1);
    });

    test('should return link context from only one concurrent delivery', async () => {
      const previousLink = {
        url: 'https://example-site.com/article',
        channelId: 'C12345',
        messageId: '111111111.111111',
        userId: 'U54321',
        timestamp: '2023-03-01T12:00:00.000Z',
      };
      mockKVStore.get.mockImplementation(async (key: string) =>
        key.includes('example-site.com') ? previousLink : null,
      );
      const message = {
        text: 'Check out <https://example-site.com/article>',
        ts: '123456789.123456',
        channel: 'C12345',
        user: 'U12345',
      };

      const results = await Promise.all([
        processMessageLinks(message, mockKVStore, mockLogger),
        processMessageLinks(message, mockKVStore, mockLogger),
      ]);

      expect(results.filter((result) => result.response)).toHaveLength(1);
      expect(mockKVStore.set).toHaveBeenCalledTimes(1);
    });

    test('should not recreate a link after its message was deleted', async () => {
      mockKVStore.list.mockResolvedValue({
        keys: ['link-entry:canonical:0-deleted'],
        listComplete: true,
      });
      mockKVStore.get.mockImplementation(async (key: string) =>
        key.endsWith(':0-deleted') ? true : null,
      );

      const result = await processMessageLinks(
        {
          text: 'Check out <https://example-site.com/article>',
          ts: '123456789.123456',
          channel: 'C12345',
          user: 'U12345',
        },
        mockKVStore,
        mockLogger,
      );

      expect(result.response).toBeUndefined();
      expect(mockKVStore.set).not.toHaveBeenCalled();
    });

    test('should identify when a link was previously shared by another user', async () => {
      // Set up a previously shared link
      const previousLink = {
        url: 'https://example-site.com/article',
        channelId: 'C12345',
        messageId: '111111111.111111',
        userId: 'U54321', // Different user
        timestamp: '2023-03-01T12:00:00.000Z',
      };

      // Mock that we'll find the previous link
      mockKVStore.get.mockImplementation(async (key: string) => {
        if (key.includes('example-site.com')) {
          return previousLink;
        }
        return null;
      });

      const message = {
        text: 'Check out <https://example-site.com/article>',
        ts: '123456789.123456',
        channel: 'C12345',
        user: 'U12345',
      };

      const result = await processMessageLinks(message, mockKVStore, mockLogger);

      // Verify link was detected
      expect(result.linksFound).toHaveLength(1);
      expect(result.linksFound).toContain('https://example-site.com/article');

      // Verify response was generated
      expect(result.response).toBeDefined();
      expect(result.response).toContain('also being discussed');
      expect(result.response).toContain('C12345');

      // Existing shares are read for context; this message is stored separately.
      expect(mockKVStore.get).toHaveBeenCalled();
      expect(mockKVStore.set).toHaveBeenCalledTimes(1);
    });

    test('should notify when a different message shared the link moments earlier', async () => {
      const previousLink = {
        url: 'https://example-site.com/article',
        channelId: 'C12345',
        messageId: '111111111.111111',
        userId: 'U54321',
        timestamp: new Date().toISOString(),
      };
      mockKVStore.get.mockImplementation(async (key: string) =>
        key.includes('example-site.com') ? previousLink : null,
      );

      const result = await processMessageLinks(
        {
          text: 'Check out <https://example-site.com/article>',
          ts: '123456789.123456',
          channel: 'C12345',
          user: 'U12345',
        },
        mockKVStore,
        mockLogger,
      );

      expect(result.response).toContain('also being discussed');
    });

    test('should handle link URL variations and still detect previous shares', async () => {
      // Set up a previously shared link with one URL format
      const previousLink = {
        url: 'https://example-site.com/article',
        channelId: 'C12345',
        messageId: '111111111.111111',
        userId: 'U54321', // Different user
        timestamp: '2023-03-01T12:00:00.000Z',
      };

      // Mock that we'll find the previous link even with a different URL format
      mockKVStore.get.mockImplementation(async (key: string) => {
        if (key.includes('example-site.com')) {
          return previousLink;
        }
        return null;
      });

      // Use a different URL format in the new message
      const message = {
        text: 'Check out <http://www.example-site.com/article>',
        ts: '123456789.123456',
        channel: 'C12345',
        user: 'U12345',
      };

      const result = await processMessageLinks(message, mockKVStore, mockLogger);

      // Verify link was detected
      expect(result.linksFound).toHaveLength(1);

      // Verify response was generated, confirming URL normalization worked
      expect(result.response).toBeDefined();
      expect(result.response).toContain('also being discussed');
      expect(result.response).toContain('C12345');
    });

    test('should notify when a user reshares their own link', async () => {
      // Set up a previously shared link by the same user
      const previousLink = {
        url: 'https://example-site.com/article',
        channelId: 'C12345',
        messageId: '111111111.111111',
        userId: 'U12345', // Same user
        timestamp: '2023-03-01T12:00:00.000Z',
      };

      // Mock that we'll find the previous link
      mockKVStore.get.mockImplementation(async (key: string) => {
        if (key.includes('example-site.com')) {
          return previousLink;
        }
        return null;
      });

      const message = {
        text: 'Resharing <https://example-site.com/article>',
        ts: '123456789.123456',
        channel: 'C12345',
        user: 'U12345', // Same user
      };

      const result = await processMessageLinks(message, mockKVStore, mockLogger);

      // Verify link was detected
      expect(result.linksFound).toHaveLength(1);
      expect(result.linksFound).toContain('https://example-site.com/article');

      expect(result.response).toBeDefined();
      expect(result.response).toContain('also being discussed');
    });

    test('should create proper thread permalinks when original message was in a thread', async () => {
      // Set up a previously shared link in a thread
      const previousLink = {
        url: 'https://example-site.com/article',
        channelId: 'C12345',
        messageId: '111111111.111111',
        userId: 'U54321',
        timestamp: '2023-03-01T12:00:00.000Z',
        thread_ts: '111111000.000000', // This message was in a thread
      };

      mockKVStore.get.mockImplementation(async (key: string) => {
        if (key.includes('example-site.com')) {
          return previousLink;
        }
        return null;
      });

      const message = {
        text: 'Check out <https://example-site.com/article>',
        ts: '123456789.123456',
        channel: 'C12345',
        user: 'U12345',
        // Current message is not in a thread
      };

      const result = await processMessageLinks(message, mockKVStore, mockLogger);

      // Verify response was generated
      expect(result.response).toBeDefined();
      expect(result.response).toContain('also being discussed');
      expect(result.response).toContain('?thread_ts=111111000.000000&cid=C12345');

      // Logs retain the outcome without recording the full permalink.
      expect(mockLogger.debug).toHaveBeenCalledWith(
        'Created permalink',
        expect.objectContaining({
          isThreaded: true,
        }),
      );
    });

    test('should correctly identify messages in the same thread', async () => {
      // Set up a previously shared link in a thread
      const previousLink = {
        url: 'https://example-site.com/article',
        channelId: 'C12345',
        messageId: '111111111.111111',
        userId: 'U54321',
        timestamp: '2023-03-01T12:00:00.000Z',
        thread_ts: '100000000.000000', // This is the parent thread
      };

      mockKVStore.get.mockImplementation(async (key: string) => {
        if (key.includes('example-site.com')) {
          return previousLink;
        }
        return null;
      });

      const message = {
        text: 'Check out <https://example-site.com/article> again',
        ts: '123456789.123456',
        channel: 'C12345',
        user: 'U12345',
        thread_ts: '100000000.000000', // Same thread as the previous message
      };

      const result = await processMessageLinks(message, mockKVStore, mockLogger);

      // Should identify as same thread and message accordingly
      expect(result.response).toBeDefined();
      expect(result.response).toContain('previously shared in this thread');
      expect(result.response).toContain('U54321'); // Mentioned original sharer
    });

    test('should not notify for links on the allowlist', async () => {
      // Set up a previously shared link from an allowlisted domain
      const previousLink = {
        url: 'https://apple.com/iphone',
        channelId: 'C12345',
        messageId: '111111111.111111',
        userId: 'U54321',
        timestamp: '2023-03-01T12:00:00.000Z',
      };

      mockKVStore.get.mockImplementation(async (key: string) => {
        if (key.includes('apple.com')) {
          return previousLink;
        }
        return null;
      });

      const message = {
        text: 'Check out <https://apple.com/iphone>',
        ts: '123456789.123456',
        channel: 'C12345',
        user: 'U12345',
      };

      const result = await processMessageLinks(message, mockKVStore, mockLogger);

      // There should be a link found
      expect(result.linksFound).toHaveLength(1);
      expect(result.linksFound).toContain('https://apple.com/iphone');

      // But no notification should be sent due to allowlist
      expect(result.response).toBeUndefined();

      expect(mockKVStore.set).toHaveBeenCalledTimes(1);
      expect(mockKVStore.list).not.toHaveBeenCalled();
    });

    describe('Link Extraction', () => {
      test('should handle karma commands properly', async () => {
        const message = {
          text: '<@U12345> += 11.4 and <@U67890> -= 2.6',
          ts: '123456789.123456',
          channel: 'C12345',
          user: 'U12345',
        };

        const result = await processMessageLinks(message, mockKVStore, mockLogger);

        // Should not find any links in this message
        expect(result.linksFound).toHaveLength(0);
        expect(mockKVStore.set).not.toHaveBeenCalled();
      });

      test('should handle date formats properly', async () => {
        const message = {
          text: 'This release is version 24.07.26 and will be deployed tomorrow',
          ts: '123456789.123456',
          channel: 'C12345',
          user: 'U12345',
        };

        const result = await processMessageLinks(message, mockKVStore, mockLogger);

        // Should not find any links in this message
        expect(result.linksFound).toHaveLength(0);
        expect(mockKVStore.set).not.toHaveBeenCalled();
      });

      test('should handle IP-like formats properly', async () => {
        const message = {
          text: 'The server IP is 192.168.0.1 and the alternate is 10.0.0.1',
          ts: '123456789.123456',
          channel: 'C12345',
          user: 'U12345',
        };

        const result = await processMessageLinks(message, mockKVStore, mockLogger);

        // Should not find any links in this message as they're IPs
        expect(result.linksFound).toHaveLength(0);
        expect(mockKVStore.set).not.toHaveBeenCalled();
      });

      test('should handle version numbers properly', async () => {
        const message = {
          text: 'We just upgraded to version 11.4.0 from 10.3.2',
          ts: '123456789.123456',
          channel: 'C12345',
          user: 'U12345',
        };

        const result = await processMessageLinks(message, mockKVStore, mockLogger);

        // Should not find any links in this message
        expect(result.linksFound).toHaveLength(0);
        expect(mockKVStore.set).not.toHaveBeenCalled();
      });

      test('should extract valid domains with numeric components', async () => {
        const message = {
          text: 'Visit <http://123.io/path> and <https://456.com/path> for more information',
          ts: '123456789.123456',
          channel: 'C12345',
          user: 'U12345',
        };

        const result = await processMessageLinks(message, mockKVStore, mockLogger);

        // Should find these as they are valid domains with proper TLDs
        expect(result.linksFound).toHaveLength(2);
        expect(result.linksFound).toContain('http://123.io/path');
        expect(result.linksFound).toContain('https://456.com/path');
      });

      test('should extract domains with newer or less common TLDs', async () => {
        const message = {
          text: 'Check out <https://plinky.ai/docs> and <https://redpanda.club/news> and my website at <http://example.xyz/about>',
          ts: '123456789.123456',
          channel: 'C12345',
          user: 'U12345',
        };

        const result = await processMessageLinks(message, mockKVStore, mockLogger);

        // Should find all three domains with different TLDs
        expect(result.linksFound).toHaveLength(3);
        expect(result.linksFound).toContain('https://plinky.ai/docs');
        expect(result.linksFound).toContain('https://redpanda.club/news');
        expect(result.linksFound).toContain('http://example.xyz/about');
      });

      test('should handle country-specific TLDs and numeric subdomain parts', async () => {
        const message = {
          text: 'Sites to check: <https://gov.uk/services>, <http://123.music.jp/news>, and <https://web3.foundation/about>',
          ts: '123456789.123456',
          channel: 'C12345',
          user: 'U12345',
        };

        const result = await processMessageLinks(message, mockKVStore, mockLogger);

        // Should find all three domains
        expect(result.linksFound).toHaveLength(3);
        expect(result.linksFound).toContain('https://gov.uk/services');
        expect(result.linksFound).toContain('http://123.music.jp/news');
        expect(result.linksFound).toContain('https://web3.foundation/about');
      });

      test('should handle karma commands with IP-like formats', async () => {
        const message = {
          text: '<@U12345> += 24.7.0.26 and a real IP address is 192.168.1.1',
          ts: '123456789.123456',
          channel: 'C12345',
          user: 'U12345',
        };

        const result = await processMessageLinks(message, mockKVStore, mockLogger);

        // Should not extract any IP addresses as links
        expect(result.linksFound).toHaveLength(0);
      });

      test('should handle mixed content with karma commands and real links', async () => {
        const message = {
          text: '<@U12345> += 11.4 points for sharing <https://github.com/mergesort> and <@U67890> -= 2.6',
          ts: '123456789.123456',
          channel: 'C12345',
          user: 'U12345',
        };

        const result = await processMessageLinks(message, mockKVStore, mockLogger);

        // Should find only the GitHub link
        expect(result.linksFound).toHaveLength(1);
        expect(result.linksFound[0]).toBe('https://github.com/mergesort');
      });

      test('should not extract URLs from inline code blocks', async () => {
        const message = {
          text: 'I want to show you `<https://github.com/mergesort/Camille>` so you can look at the code',
          ts: '123456789.123456',
          channel: 'C12345',
          user: 'U12345',
        };

        const result = await processMessageLinks(message, mockKVStore, mockLogger);

        // Should not extract URL from inline code block
        expect(result.linksFound).toHaveLength(0);
      });

      test('should not extract URLs from multi-line code blocks', async () => {
        const message = {
          text: 'Check this example code:\n```\nURL(string: <https://github.com/mergesort/Camille>)!\n```\nLooks good?',
          ts: '123456789.123456',
          channel: 'C12345',
          user: 'U12345',
        };

        const result = await processMessageLinks(message, mockKVStore, mockLogger);

        // Should not extract URL from multi-line code block
        expect(result.linksFound).toHaveLength(0);
      });

      test('ignores fenced links after an unmatched backtick', async () => {
        const result = await processMessageLinks(
          {
            text: 'Use a ` character\n```\n<https://github.com/mergesort/Camille>\n```',
            ts: '123456789.123456',
            channel: 'C12345',
            user: 'U12345',
          },
          mockKVStore,
          mockLogger,
        );

        expect(result.linksFound).toEqual([]);
      });

      test('should still extract URLs outside of code blocks', async () => {
        const message = {
          text: 'Check the docs at <https://github.com/mergesort/Camille> and here\'s some example code: `let url = "<https://example.com/docs>"`',
          ts: '123456789.123456',
          channel: 'C12345',
          user: 'U12345',
        };

        const result = await processMessageLinks(message, mockKVStore, mockLogger);

        // Should only extract URL outside of code block
        expect(result.linksFound).toHaveLength(1);
        expect(result.linksFound[0]).toBe('https://github.com/mergesort/Camille');
      });

      test('should handle messages with both inline and multi-line code blocks', async () => {
        const message = {
          text: 'Real link: <https://github.com/mergesort> and code examples: `<https://example.com/docs>` and ```\nvar url = "<https://test.com>";\n```',
          ts: '123456789.123456',
          channel: 'C12345',
          user: 'U12345',
        };

        const result = await processMessageLinks(message, mockKVStore, mockLogger);

        // Should only extract real URL outside of code blocks
        expect(result.linksFound).toHaveLength(1);
        expect(result.linksFound[0]).toBe('https://github.com/mergesort');
      });

      test('should detect Slack-formatted URLs', async () => {
        const message = {
          text: 'Check out <https://example.com/docs|Example Site> and <https://github.com/mergesort>',
          ts: '123456789.123456',
          channel: 'C12345',
          user: 'U12345',
        };

        const result = await processMessageLinks(message, mockKVStore, mockLogger);

        // Should detect both links - one with display text and one without
        expect(result.linksFound).toHaveLength(2);
        expect(result.linksFound).toContain('https://example.com/docs');
        expect(result.linksFound).toContain('https://github.com/mergesort');
      });

      test('should not confuse user or channel mentions with links', async () => {
        const message = {
          text: 'Hey <@U12345> check <#C12345> channel and see <https://example.com/docs>',
          ts: '123456789.123456',
          channel: 'C12345',
          user: 'U12345',
        };

        const result = await processMessageLinks(message, mockKVStore, mockLogger);

        // Should only detect the actual link, not the mentions
        expect(result.linksFound).toHaveLength(1);
        expect(result.linksFound).toContain('https://example.com/docs');
      });

      test('should detect domains when Slack auto-wraps them in brackets', async () => {
        // This simulates what happens when Slack auto-linkifies bare domains
        const message = {
          text: 'I love using <sky.app> and <bsky.app> for social media',
          ts: '123456789.123456',
          channel: 'C12345',
          user: 'U12345',
        };

        const result = await processMessageLinks(message, mockKVStore, mockLogger);

        // Should NOT detect these since they are bare domains without protocols or paths
        // Even though Slack wraps them in brackets, we filter out simple bare domains
        expect(result.linksFound).toHaveLength(0);
        expect(mockKVStore.set).not.toHaveBeenCalled();
      });

      test('should handle mixed bare and auto-wrapped domains', async () => {
        // This simulates a scenario where some domains are auto-wrapped and others aren't
        const message = {
          text: 'Check out <sky.app> but also mentioned bsky.app and <https://github.com/mergesort>',
          ts: '123456789.123456',
          channel: 'C12345',
          user: 'U12345',
        };

        const result = await processMessageLinks(message, mockKVStore, mockLogger);

        // Should only detect the full URL with protocol, not the bare domains
        expect(result.linksFound).toHaveLength(1);
        expect(result.linksFound).toContain('https://github.com/mergesort');
        expect(result.linksFound).not.toContain('sky.app');
        expect(result.linksFound).not.toContain('bsky.app');
      });

      test('should detect URLs with paths even without protocols', async () => {
        // This tests the distinction between bare domains and URLs with meaningful paths
        const message = {
          text: 'Simple domains: <aol.com> and <sky.app> but URLs with paths: <aol.com/123> and <bsky.app/profile/user>',
          ts: '123456789.123456',
          channel: 'C12345',
          user: 'U12345',
        };

        const result = await processMessageLinks(message, mockKVStore, mockLogger);

        // Should detect URLs with paths but not simple bare domains
        expect(result.linksFound).toHaveLength(2);
        expect(result.linksFound).toContain('aol.com/123');
        expect(result.linksFound).toContain('bsky.app/profile/user');
        expect(result.linksFound).not.toContain('aol.com');
        expect(result.linksFound).not.toContain('sky.app');
      });

      test('should handle Phoronix URL scenario correctly', async () => {
        // Test the specific scenario mentioned by the user
        mockKVStore.get.mockResolvedValue(null); // No existing links

        const message = {
          text: 'Check out <https://www.phoronix.com/news/Apple-Touch-Bar-Display-Linux>',
          ts: '123456789.123456',
          channel: 'C12345',
          user: 'U12345',
        };

        const result = await processMessageLinks(message, mockKVStore, mockLogger);

        // Should detect the Phoronix URL
        expect(result.linksFound).toHaveLength(1);
        expect(result.linksFound).toContain(
          'https://www.phoronix.com/news/Apple-Touch-Bar-Display-Linux',
        );
        expect(result.response).toBeUndefined(); // No previous link, so no response

        // Verify storage was called to save the link
        expect(mockKVStore.set).toHaveBeenCalledWith(
          expect.stringMatching(/^link-entry:.*:1-share$/),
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

      test('should NOT detect bare domains like hello.app', async () => {
        // Test the structural-based filtering approach
        mockKVStore.get.mockResolvedValue(null);

        const testCases = [
          // Simple bare domains - should not be detected (structural filtering)
          { text: 'hello.app', expected: 0 },
          { text: '<hello.app>', expected: 0 },
          { text: '<hello.io>', expected: 0 },
          { text: '<mysite.dev>', expected: 0 },
          { text: '<example.com>', expected: 0 },
          { text: '<test123.org>', expected: 0 },
          { text: '<simple.net>', expected: 0 },

          // Multi-word domains - still filtered out (conservative approach)
          { text: '<my-app.com>', expected: 0 },
          { text: '<cool-site.io>', expected: 0 },

          // Slack-wrapped with display text - should not be detected
          { text: '<hello.app|Hello App>', expected: 0 },

          // With protocol but no path/query/hash - still bare, should not be detected
          { text: '<https://hello.app>', expected: 0 },
          { text: '<http://hello.app>', expected: 0 },

          // With meaningful paths - should be detected
          { text: '<hello.app/path>', expected: 1 },
          { text: '<hello.app/docs/api>', expected: 1 },
          { text: '<simple.com/user/repo>', expected: 1 },

          // Bare subdomains (no path/query/hash) should also be ignored
          { text: '<api.hello.app>', expected: 0 },
          { text: '<docs.example.com>', expected: 0 },
          { text: '<mail.google.com>', expected: 0 },

          // Bare domains with ports (no path/query/hash) should be ignored
          { text: '<example.com:8080>', expected: 0 },
          { text: '<api.service.com:9000>', expected: 0 },

          // With query parameters - should be detected
          { text: '<hello.app?ref=123>', expected: 1 },
          { text: '<example.com?utm_source=slack>', expected: 1 },

          // With fragments - should be detected
          { text: '<hello.app#section>', expected: 1 },
          { text: '<docs.com#getting-started>', expected: 1 },

          // Edge cases with empty paths - should not be detected
          { text: '<hello.app/>', expected: 0 },
          { text: '<hello.app//>', expected: 0 },

          // www subdomain should still be filtered out (common casual mention)
          { text: '<www.hello.app>', expected: 0 },
        ];

        for (const testCase of testCases) {
          const message = {
            text: testCase.text,
            ts: '123456789.123456',
            channel: 'C12345',
            user: 'U12345',
          };

          const result = await processMessageLinks(message, mockKVStore, mockLogger);

          expect(result.linksFound).toHaveLength(testCase.expected);

          if (testCase.expected === 0) {
            expect(result.response).toBeUndefined();
          }
        }
      });
    });
  });

  describe('processMessageDeletion', () => {
    test('should delete link reference when message is deleted', async () => {
      // Set up a test link that exists in storage
      const existingLink = {
        url: 'https://example-site.com/article',
        channelId: 'C12345',
        messageId: '123456789.123456',
        userId: 'U12345',
        timestamp: '2023-03-01T12:00:00.000Z',
      };

      mockKVStore.get.mockImplementation(async (key: string) => {
        if (key.includes('example-site.com')) {
          return existingLink;
        }
        return null;
      });

      const event = {
        ts: '123456789.123456',
        channel: 'C12345',
        previous_message: {
          text: 'Check out <https://example-site.com/article>',
          ts: '123456789.123456',
          user: 'U12345',
        },
      };

      await processMessageDeletion(event, mockKVStore, mockLogger);

      // Verify the link was found and deleted
      expect(mockKVStore.get).toHaveBeenCalledWith(expect.stringContaining('example-site.com'));
      expect(mockKVStore.delete).toHaveBeenCalledWith(expect.stringContaining('example-site.com'));
      expect(mockLogger.debug).toHaveBeenCalledWith(
        'Message deletion: Recorded link deletion',
        expect.objectContaining({
          messageTs: '123456789.123456',
        }),
      );
    });

    test('should not delete link reference when message is different', async () => {
      // Set up a test link that exists in storage but with a different message ID
      const existingLink = {
        url: 'https://example-site.com/article',
        channelId: 'C12345',
        messageId: '999999999.999999', // Different from the deleted message
        userId: 'U12345',
        timestamp: '2023-03-01T12:00:00.000Z',
      };

      mockKVStore.get.mockImplementation(async (key: string) => {
        if (key.includes('example-site.com')) {
          return existingLink;
        }
        return null;
      });

      const event = {
        ts: '123456789.123456',
        channel: 'C12345',
        previous_message: {
          text: 'Check out <https://example-site.com/article>',
          ts: '123456789.123456', // Different from the stored link
          user: 'U12345',
        },
      };

      await processMessageDeletion(event, mockKVStore, mockLogger);

      // The unrelated legacy record remains, while a tombstone is still recorded.
      expect(mockKVStore.get).toHaveBeenCalledWith(expect.stringContaining('example-site.com'));
      expect(mockKVStore.delete).not.toHaveBeenCalled();
      expect(mockKVStore.set).toHaveBeenCalledWith(
        expect.stringMatching(/^link-entry:.*:0-deleted$/),
        true,
        expect.objectContaining({ expirationTtl: 604800 }),
      );
      expect(mockLogger.debug).toHaveBeenCalledWith(
        'Message deletion: Recorded link deletion',
        expect.objectContaining({
          messageTs: '123456789.123456',
        }),
      );
    });

    test('should handle multiple links in a deleted message', async () => {
      // Set up multiple test links
      mockKVStore.get.mockImplementation(async (key: string) => {
        if (key.includes('example-site.com')) {
          return {
            url: 'https://example-site.com/article',
            channelId: 'C12345',
            messageId: '123456789.123456',
            userId: 'U12345',
            timestamp: '2023-03-01T12:00:00.000Z',
          };
        } else if (key.includes('another-site.com')) {
          return {
            url: 'https://another-site.com/post',
            channelId: 'C12345',
            messageId: '123456789.123456',
            userId: 'U12345',
            timestamp: '2023-03-01T12:00:00.000Z',
          };
        }
        return null;
      });

      const event = {
        ts: '123456789.123456',
        channel: 'C12345',
        previous_message: {
          text: 'Check out <https://example-site.com/article> and <https://another-site.com/post>',
          ts: '123456789.123456',
          user: 'U12345',
        },
      };

      await processMessageDeletion(event, mockKVStore, mockLogger);

      // Verify both links were found and deleted
      expect(mockKVStore.delete).toHaveBeenCalledTimes(2);
      expect(mockKVStore.set).toHaveBeenCalledTimes(2);
      expect(mockKVStore.delete).toHaveBeenCalledWith(expect.stringContaining('example-site.com'));
      expect(mockKVStore.delete).toHaveBeenCalledWith(expect.stringContaining('another-site.com'));
    });

    test('should ignore messages without previous content', async () => {
      const event = {
        ts: '123456789.123456',
        channel: 'C12345',
        // No previous_message property
      };

      await processMessageDeletion(event, mockKVStore, mockLogger);

      // Should log that no previous message content is available
      expect(mockLogger.debug).toHaveBeenCalledWith(
        'Message deletion: No previous message content available',
        expect.any(Object),
      );

      // No storage operations should be performed
      expect(mockKVStore.get).not.toHaveBeenCalled();
      expect(mockKVStore.delete).not.toHaveBeenCalled();
    });

    test('should handle messages with no links', async () => {
      const event = {
        ts: '123456789.123456',
        channel: 'C12345',
        previous_message: {
          text: 'This is a message with no links',
          ts: '123456789.123456',
          user: 'U12345',
        },
      };

      await processMessageDeletion(event, mockKVStore, mockLogger);

      // Should log that no links were found
      expect(mockLogger.debug).toHaveBeenCalledWith(
        'Message deletion: No links found in deleted message',
        expect.any(Object),
      );

      // No storage operations should be performed
      expect(mockKVStore.get).not.toHaveBeenCalled();
      expect(mockKVStore.delete).not.toHaveBeenCalled();
    });
  });
});
