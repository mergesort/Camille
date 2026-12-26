import * as fc from 'fast-check';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import {
  getLinkData,
  hasProcessedLinkShare,
  normalizeUrl,
  recordLinkDeletion,
  storeLink,
} from '../storage';
import { createMemoryStore } from './test-store';
import { createHash } from 'node:crypto';

describe('Link Tracking Storage', () => {
  describe('normalizeUrl', () => {
    test('Slack labels and tracking parameters do not change a shared link’s identity', async () => {
      await fc.assert(
        fc.property(fc.string(), fc.nat(), (term, campaign) => {
          const url = new URL('https://www.example.org/search');
          url.searchParams.set('q', term);
          const target = url.href;
          url.searchParams.set('utm_source', String(campaign));
          const normalized = normalizeUrl(`<${url.href}|Search>`);
          expect(normalized).toBe(normalizeUrl(target));
          expect(new URL('https://' + normalized).searchParams.get('q')).toBe(term);
        }),
      );
    });

    test.each([
      ['<https://www.example.com/|Home>', 'example.com'],
      ['http://example.com', 'example.com'],
      ['https://www.example.com:443/docs', 'example.com/docs'],
      ['https://youtu.be:8443/abc?si=abc', 'youtu.be:8443/abc?si=abc'],
      ['www.example.com/docs?utm_source=x&q=a#part', 'example.com/docs?q=a'],
      [
        'https://mail.example.com/search?s=a&t=2&si=keep',
        'mail.example.com/search?s=a&t=2&si=keep',
      ],
      ['https://x.com/u/status/1?a=abc&s=46&t=xyz', 'x.com/u/status/1'],
      ['<https://x.com/u/status/1?WB=abc&amp;s=46>', 'x.com/u/status/1'],
      ['https://x.com/search?q=swift&WB=abc', 'x.com/search?q=swift&WB=abc'],
      [
        'https://x.com/i/redirect?s=46&t=xyz&utm_source=x',
        'x.com/i/redirect?s=46&t=xyz&utm_source=x',
      ],
      ['<https://youtu.be/abc?si=xyz&amp;t=45|Watch>', 'youtu.be/abc?t=45'],
      ['https://www.instagram.com/p/abc/?igsh=x&img_index=2', 'instagram.com/p/abc/?img_index=2'],
      [
        'https://youtube.com/watch?v=x&list=a%20b&flag&list=c&%73i=abc&FBCLID=xx',
        'youtube.com/watch?v=x&list=a%20b&flag&list=c',
      ],
      ['https://youtu.be/abc?%ZZ=x&si=abc', 'youtu.be/abc?%ZZ=x&si=abc'],
      ['https://youtu.be.example.org/abc?si=abc', 'youtu.be.example.org/abc?si=abc'],
    ])('uses the destination of %s for history', (input, expected) => {
      expect(normalizeUrl(input)).toBe(expected);
    });
  });

  describe('storeLink', () => {
    const now = 111_111_120_000;
    const week = 7 * 24 * 60 * 60 * 1000;
    beforeEach(() => {
      vi.spyOn(Date, 'now').mockReturnValue(now);
    });

    test('keeps the earliest surviving share across retries and out-of-order deletions', async () => {
      const action = fc.record({ id: fc.integer({ min: 1, max: 5 }), remove: fc.boolean() });
      await fc.assert(
        fc.asyncProperty(fc.array(action, { minLength: 1, maxLength: 20 }), async (actions) => {
          const storage = createMemoryStore();
          const url = 'https://example.com/page';
          for (const { id, remove } of actions) {
            const share = linkData(String(111111110 + id) + '.123456', 'C' + id);
            if (remove) await recordLinkDeletion(share.channelId, share.messageId, storage);
            else await storeLink(url, share, storage);
          }
          const surviving = actions.filter((a) => !actions.some((b) => b.id === a.id && b.remove));
          const first = Math.min(...surviving.map((a) => a.id));
          expect((await getLinkData(url, storage))?.channelId ?? null).toBe(
            surviving.length ? 'C' + first : null,
          );
        }),
      );
    });

    test('stores each message under a separate key', async () => {
      const storage = createMemoryStore();
      const first = linkData('111111111.111111', 'C12345');
      const second = linkData('111111112.222222', 'C67890');

      await storeLink('https://www.example.com/page', first, storage);
      await storeLink('https://example.com/page', second, storage);

      expect(storage.entries).toHaveLength(2);
      const hash = createHash('sha256').update('example.com/page').digest('hex');
      expect(storage.entries.every(([key]) => key.startsWith('link:' + hash + ':'))).toBe(true);
      expect(new Set(storage.entries.map(([key]) => key)).size).toBe(2);
    });

    test('reuses the same key and expiration when Slack retries a message', async () => {
      const storage = createMemoryStore();
      const share = linkData('111111111.111111', 'C12345');

      await storeLink(share.url, share, storage);
      vi.mocked(Date.now).mockReturnValue(now + 60_000);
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

    test('long URLs fit in KV and stay isolated from other links', async () => {
      const storage = createMemoryStore();
      const url = 'https://example.com/' + 'a'.repeat(510);
      const share = { ...linkData('111111111.111111', 'C12345'), url };
      await storeLink(url, share, storage);
      await expect(getLinkData(url + 'b', storage)).resolves.toBeNull();
      await expect(getLinkData(url, storage)).resolves.toEqual(share);
      await recordLinkDeletion(share.channelId, share.messageId, storage);
      await expect(getLinkData(url, storage)).resolves.toBeNull();
      for (const [key] of storage.entries) expect(key.length).toBeLessThanOrEqual(512);
    });

    test('skips a stored share whose timestamp used to be dropped from the key', async () => {
      const storage = createMemoryStore();
      const url = 'https://youtu.be/abc';
      const old = { ...linkData('111111111.111111', 'C12345'), url: url + '?t=45' };
      const current = { ...linkData('111111112.222222', 'C67890'), url };
      await storeLink(url, old, storage);
      await storeLink(url, current, storage);
      await expect(getLinkData(url, storage)).resolves.toEqual(current);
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

    test('starts fresh without reading or changing URL-keyed records', async () => {
      const storage = createMemoryStore();
      const oldKey = 'link:example.com/page';
      const old = linkData('111111111.111111', 'C12345');
      const current = linkData('111111112.222222', 'C67890');
      await storage.set(oldKey, old);
      const get = vi.spyOn(storage, 'get');
      const list = vi.spyOn(storage, 'list');

      await expect(getLinkData(old.url, storage)).resolves.toBeNull();
      await storeLink(current.url, current, storage);
      await recordLinkDeletion(old.channelId, old.messageId, storage);
      await expect(getLinkData(current.url, storage)).resolves.toEqual(current);
      expect(get).not.toHaveBeenCalledWith(oldKey);
      for (const [{ prefix }] of list.mock.calls) expect(prefix).toMatch(/^link:[a-f0-9]{64}:$/);
      await expect(storage.get(oldKey)).resolves.toEqual(old);
    });

    test('promotes the next share when the earliest message is deleted', async () => {
      const storage = createMemoryStore();
      const earlier = linkData('111111111.111111', 'C12345');
      const later = linkData('111111112.222222', 'C67890');
      await storeLink('https://example.com/page', earlier, storage);
      await storeLink('https://example.com/page', later, storage);

      await recordLinkDeletion(earlier.channelId, earlier.messageId, storage);
      await expect(getLinkData('https://example.com/page', storage)).resolves.toEqual(later);
    });

    test('does not hide a share owned by another message', async () => {
      const storage = createMemoryStore();
      const share = linkData('111111111.111111', 'C12345');
      await storeLink('https://example.com/page', share, storage);

      await recordLinkDeletion(share.channelId, '111111113.999999', storage);
      await expect(getLinkData('https://example.com/page', storage)).resolves.toEqual(share);
    });

    test('a late write cannot outlive the deletion marker', async () => {
      const storage = createMemoryStore();
      const share = linkData('111111111.111111', 'C12345');
      await recordLinkDeletion(share.channelId, share.messageId, storage);

      vi.mocked(Date.now).mockReturnValue(now + 60_000);
      await storeLink(share.url, share, storage);
      await expect(getLinkData(share.url, storage)).resolves.toBeNull();
      expect(storage.entries).toHaveLength(2);

      // Once the marker expires, neither record should remain in KV.
      vi.mocked(Date.now).mockReturnValue(now + week + 1000);
      await expect(getLinkData(share.url, storage)).resolves.toBeNull();
      await expect(
        hasProcessedLinkShare(share.url, share.channelId, share.messageId, storage),
      ).resolves.toBe(false);
    });

    test('skips retries with a minute or less left in the retention window', async () => {
      const storage = createMemoryStore();
      const share = linkData('111111111.111111', 'C12345');
      vi.mocked(Date.now).mockReturnValue(Date.parse(share.timestamp) + week - 60_000);
      await storeLink(share.url, share, storage);
      expect(storage.entries).toHaveLength(0);
    });

    test('honors a deletion when the share appears on the next page', async () => {
      const storage = createMemoryStore();
      const list = storage.list;
      storage.list = (options) => list({ ...options, limit: 1 });
      const removed = linkData('111111111.111111', 'C12345');
      const active = linkData('111111112.222222', 'C67890');
      await storeLink(removed.url, removed, storage);
      const key = storage.entries[0]![0];
      await storage.set(key.replace(':1-share', ':0-deleted'), true);
      await storeLink(active.url, active, storage);
      await expect(getLinkData(active.url, storage)).resolves.toEqual(active);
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
