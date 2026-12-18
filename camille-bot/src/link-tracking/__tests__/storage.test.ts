import {
  getLinkData,
  hasProcessedLinkShare,
  normalizeUrl,
  recordLinkDeletion,
  storeLink,
} from '../storage';
import type { KVStore, KVStoreOptions } from '../../shared/storage/kv-store';

describe('Link Tracking Storage', () => {
  describe('normalizeUrl', () => {
    test('should handle URLs with protocols', () => {
      expect(normalizeUrl('https://www.google.com')).toBe('google.com');
      expect(normalizeUrl('http://www.google.com')).toBe('google.com');
    });

    test('should handle URLs without protocols', () => {
      expect(normalizeUrl('google.com')).toBe('google.com');
      expect(normalizeUrl('www.google.com')).toBe('google.com');
    });

    test('should handle URLs with trailing slashes', () => {
      expect(normalizeUrl('https://www.google.com/')).toBe('google.com');
      expect(normalizeUrl('google.com/')).toBe('google.com');
    });

    test('should remove Slack formatting', () => {
      expect(normalizeUrl('<https://www.google.com>')).toBe('google.com');
      expect(normalizeUrl('<google.com>')).toBe('google.com');
    });

    test('should handle Slack pipe format', () => {
      expect(normalizeUrl('https://google.com|google.com')).toBe('google.com');
      expect(normalizeUrl('<http://google.com|google.com>')).toBe('google.com');
    });

    test('should remove tracking parameters', () => {
      expect(normalizeUrl('https://google.com?utm_source=twitter')).toBe('google.com');
      expect(normalizeUrl('https://google.com?utm_source=twitter&q=test')).toBe(
        'google.com?q=test',
      );
    });

    test('should preserve paths and valid parameters', () => {
      expect(normalizeUrl('https://google.com/search?q=test')).toBe('google.com/search?q=test');
      expect(normalizeUrl('www.example.com/path/to/page.html')).toBe(
        'example.com/path/to/page.html',
      );
    });

    test('should handle subdomains', () => {
      expect(normalizeUrl('https://mail.google.com')).toBe('mail.google.com');
      expect(normalizeUrl('mail.google.com')).toBe('mail.google.com');
    });

    test('should normalize variations to the same URL', () => {
      // Various ways to format the same URL
      const variations = [
        'https://example.com',
        'http://example.com',
        'http://www.example.com',
        'https://www.example.com',
        'example.com',
        'www.example.com',
        'example.com/',
      ];

      // All variations should normalize to the same URL
      const normalized = variations.map((url) => normalizeUrl(url));

      // Check that all normalized URLs are the same
      const expectedNormalized = 'example.com';
      normalized.forEach((url) => {
        expect(url).toBe(expectedNormalized);
      });
    });

    test('should normalize http and https to the same URL (always https)', () => {
      const httpUrl = 'http://example.com/page';
      const httpsUrl = 'https://example.com/page';

      expect(normalizeUrl(httpUrl)).toBe(normalizeUrl(httpsUrl));
      expect(normalizeUrl(httpUrl)).toBe('example.com/page');
      expect(normalizeUrl(httpsUrl)).toBe('example.com/page');
    });

    test('should normalize URLs with and without protocol', () => {
      // Various forms of the same URL with different protocols or no protocol
      const urls = [
        'http://example.com',
        'https://example.com',
        'example.com',
        'http://www.example.com',
        'https://www.example.com',
        'www.example.com',
      ];

      // All should normalize to the same value
      const expected = 'example.com';

      // Check that all normalize to the same value
      const normalizedUrls = urls.map((url) => normalizeUrl(url));
      normalizedUrls.forEach((normalized) => {
        expect(normalized).toBe(expected);
      });
    });

    test('should handle trailing slashes consistently', () => {
      // Various forms of the same URL with and without trailing slashes
      const urls = [
        'example.com/',
        'example.com',
        'http://example.com/',
        'https://example.com/',
        'http://www.example.com/',
        'www.example.com/',
      ];

      // All should normalize to the same value without trailing slash
      const expected = 'example.com';

      // Check that all normalize to the same value
      const normalizedUrls = urls.map((url) => normalizeUrl(url));
      normalizedUrls.forEach((normalized) => {
        expect(normalized).toBe(expected);
      });
    });

    test('should preserve paths and parameters while normalizing protocol and www', () => {
      const urls = [
        'http://example.com/path/to/page?param=value',
        'https://example.com/path/to/page?param=value',
        'http://www.example.com/path/to/page?param=value',
        'https://www.example.com/path/to/page?param=value',
      ];

      // All should normalize to the same value
      const expected = 'example.com/path/to/page?param=value';

      // Check that all normalize to the same value
      const normalizedUrls = urls.map((url) => normalizeUrl(url));
      normalizedUrls.forEach((normalized) => {
        expect(normalized).toBe(expected);
      });
    });
  });

  describe('storeLink', () => {
    const now = 111_111_120_000;
    const week = 7 * 24 * 60 * 60 * 1000;
    beforeEach(() => {
      jest.spyOn(Date, 'now').mockReturnValue(now);
    });
    afterEach(() => jest.restoreAllMocks());

    test('stores each message under a separate key', async () => {
      const storage = createMemoryStore();
      const first = linkData('111111111.111111', 'C12345');
      const second = linkData('111111112.222222', 'C67890');

      await storeLink('https://www.example.com/page', first, storage);
      await storeLink('https://example.com/page', second, storage);

      expect(storage.entries).toHaveLength(2);
      expect(storage.entries.every(([key]) => key.startsWith('link-entry:'))).toBe(true);
      expect(new Set(storage.entries.map(([key]) => key)).size).toBe(2);
    });

    test('reuses the same key and expiration when Slack retries a message', async () => {
      const storage = createMemoryStore();
      const share = linkData('111111111.111111', 'C12345');

      await storeLink(share.url, share, storage);
      jest.mocked(Date.now).mockReturnValue(now + 60_000);
      await storeLink(share.url, share, storage);

      expect(new Set(storage.entries.map(([key]) => key)).size).toBe(1);
      expect(storage.entries.map(([, , options]) => options?.expiration)).toEqual([
        111_715_911, 111_715_911,
      ]);
      await expect(
        hasProcessedLinkShare(
          'https://example.com/page',
          share.channelId,
          share.messageId,
          storage,
        ),
      ).resolves.toBe(true);
    });

    test('selects the earliest share after simultaneous writers complete', async () => {
      const storage = createMemoryStore(true);
      const earlier = linkData('111111111.111111', 'C12345');
      const later = linkData('111111112.222222', 'C67890');

      await Promise.all([
        storeLink('https://example.com/page', later, storage),
        storeLink('https://example.com/page', earlier, storage),
      ]);

      await expect(getLinkData('https://example.com/page', storage)).resolves.toEqual(earlier);
      expect(storage.entries).toHaveLength(2);
    });

    test('a failed legacy lookup cannot prevent a deletion marker', async () => {
      const storage = createMemoryStore();
      const share = linkData('111111111.111111', 'C12345');
      const url = 'https://example.com/page';
      await storeLink(url, share, storage);
      jest.spyOn(storage, 'get').mockRejectedValueOnce(new Error('offline'));
      await expect(
        recordLinkDeletion(url, share.channelId, share.messageId, storage),
      ).rejects.toThrow('offline');
      await expect(getLinkData(url, storage)).resolves.toBeNull();
    });

    test('uses only hashed keys for links too long for legacy KV keys', async () => {
      const storage = createMemoryStore();
      const url = 'https://example.com/' + 'a'.repeat(510);
      const share = linkData('111111111.111111', 'C12345');
      const get = jest.spyOn(storage, 'get');
      await storeLink(url, share, storage);
      await expect(getLinkData(url, storage)).resolves.toEqual(share);
      await recordLinkDeletion(url, share.channelId, share.messageId, storage);
      await expect(getLinkData(url, storage)).resolves.toBeNull();
      expect(get).not.toHaveBeenCalledWith(expect.stringMatching(/^link:/));
    });

    test('skips expired shares still present in a listing', async () => {
      const storage = createMemoryStore();
      const url = 'https://example.com/page';
      const first = linkData('111111111.111111', 'C12345');
      const second = linkData('111111112.222222', 'C12345');
      await storeLink(url, first, storage);
      await storeLink(url, second, storage);
      const get = storage.get;
      storage.get = async <T>(key: string) =>
        key === storage.entries[0]?.[0] ? null : get<T>(key);
      await expect(getLinkData(url, storage)).resolves.toEqual(second);
    });

    test('keeps an earlier legacy record as the canonical share', async () => {
      const legacy = linkData('111111111.111111', 'C12345');
      const storage = createMemoryStore();
      await storage.set('link:example.com/page', legacy);
      await storeLink('https://example.com/page', linkData('111111112.222222', 'C67890'), storage);

      await expect(getLinkData('https://example.com/page', storage)).resolves.toEqual(legacy);
    });

    test('hides a deleted legacy record even if physical cleanup fails', async () => {
      const legacy = linkData('111111111.111111', 'C12345');
      const storage = createMemoryStore();
      await storage.set('link:example.com/page', legacy);
      storage.delete = async () => {
        throw new Error('delete failed');
      };

      await expect(
        recordLinkDeletion('https://example.com/page', legacy.channelId, legacy.messageId, storage),
      ).rejects.toThrow('delete failed');
      await expect(getLinkData('https://example.com/page', storage)).resolves.toBeNull();
    });

    test('promotes the next share when the earliest message is deleted', async () => {
      const storage = createMemoryStore();
      const earlier = linkData('111111111.111111', 'C12345');
      const later = linkData('111111112.222222', 'C67890');
      await storeLink('https://example.com/page', earlier, storage);
      await storeLink('https://example.com/page', later, storage);

      await recordLinkDeletion(
        'https://example.com/page',
        earlier.channelId,
        earlier.messageId,
        storage,
      );
      await expect(getLinkData('https://example.com/page', storage)).resolves.toEqual(later);
    });

    test('does not hide a share owned by another message', async () => {
      const storage = createMemoryStore();
      const share = linkData('111111111.111111', 'C12345');
      await storeLink('https://example.com/page', share, storage);

      await recordLinkDeletion(
        'https://example.com/page',
        share.channelId,
        '111111113.999999',
        storage,
      );
      await expect(getLinkData('https://example.com/page', storage)).resolves.toEqual(share);
    });

    test('a late write cannot outlive the deletion marker', async () => {
      const storage = createMemoryStore();
      const share = linkData('111111111.111111', 'C12345');
      await recordLinkDeletion(share.url, share.channelId, share.messageId, storage);

      jest.mocked(Date.now).mockReturnValue(now + 60_000);
      await storeLink(share.url, share, storage);
      await expect(getLinkData(share.url, storage)).resolves.toBeNull();
      expect(storage.entries).toHaveLength(2);

      // Once the marker expires, neither record should remain in KV.
      jest.mocked(Date.now).mockReturnValue(now + week + 1000);
      await expect(getLinkData(share.url, storage)).resolves.toBeNull();
      await expect(
        hasProcessedLinkShare(share.url, share.channelId, share.messageId, storage),
      ).resolves.toBe(false);
    });

    test('skips retries with a minute or less left in the retention window', async () => {
      const storage = createMemoryStore();
      const share = linkData('111111111.111111', 'C12345');
      jest.mocked(Date.now).mockReturnValue(Date.parse(share.timestamp) + week - 60_000);
      await storeLink(share.url, share, storage);
      expect(storage.entries).toHaveLength(0);
    });

    test('continues past a page of deleted shares', async () => {
      const storage = createMemoryStore();
      const deletedShares = Array.from({ length: 500 }, (_, index) =>
        linkData(`${String(111110000 + index)}.000001`, `C${index}`),
      );

      await Promise.all(
        deletedShares.flatMap((share) => [
          recordLinkDeletion('https://example.com/page', share.channelId, share.messageId, storage),
          storeLink('https://example.com/page', share, storage),
        ]),
      );

      const activeShare = linkData('111111113.999999', 'CACTIVE');
      await storeLink('https://example.com/page', activeShare, storage);

      await expect(getLinkData('https://example.com/page', storage)).resolves.toEqual(activeShare);
    });
  });
});

function linkData(messageId: string, channelId: string) {
  return {
    url: 'https://example.com/page',
    channelId,
    messageId,
    userId: `U${channelId}`,
    timestamp: new Date(Number(messageId.split('.')[0]) * 1000).toISOString(),
  };
}

function createMemoryStore(synchronizeFirstTwoWrites = false): KVStore & {
  entries: Array<[string, unknown, KVStoreOptions | undefined]>;
} {
  const values = new Map<string, unknown>();
  const entries: Array<[string, unknown, KVStoreOptions | undefined]> = [];
  const expires = new Map<string, number>();
  function expired(key: string) {
    return (expires.get(key) ?? Infinity) <= Date.now() / 1000;
  }
  let waitingWrites = 0;
  let releaseWrites: (() => void) | undefined;
  const writeBarrier = new Promise<void>((resolve) => {
    releaseWrites = resolve;
  });

  return {
    entries,
    async get<T>(key: string): Promise<T | null> {
      if (expired(key)) return null;
      return (values.get(key) as T | undefined) ?? null;
    },
    async list({ prefix, limit, cursor }) {
      const keys = [...values.keys()]
        .filter((key) => key.startsWith(prefix) && !expired(key))
        .sort();
      const start = cursor ? Number(cursor) : 0;
      const end = limit === undefined ? keys.length : start + limit;
      return {
        keys: keys.slice(start, end),
        listComplete: end >= keys.length,
        ...(end < keys.length ? { cursor: String(end) } : {}),
      };
    },
    async set(key, value, options): Promise<void> {
      if (synchronizeFirstTwoWrites && key.endsWith(':1-share')) {
        waitingWrites += 1;
        if (waitingWrites === 2) {
          releaseWrites?.();
        }
        await writeBarrier;
      }
      if (options?.expirationTtl) expires.set(key, Date.now() / 1000 + options.expirationTtl);
      if (options?.expiration) expires.set(key, options.expiration);
      values.set(key, value);
      entries.push([key, value, options]);
    },
    async delete(key): Promise<void> {
      values.delete(key);
    },
  };
}
