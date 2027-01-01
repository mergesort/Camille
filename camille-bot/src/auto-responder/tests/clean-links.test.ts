import * as fc from 'fast-check';
import { describe, expect, test } from 'vitest';
import { cleanSharedLinks } from '../clean-links';

describe('cleanSharedLinks', () => {
  test('preserves repeated parameters, encoding and fragments when cleaning Slack links', async () => {
    const field = fc
      .tuple(fc.constantFrom('t', 'list', 'index'), fc.string())
      .map(([key, value]) => new URLSearchParams([[key, value]]).toString());
    await fc.assert(
      fc.property(fc.array(field, { minLength: 1 }), (fields) => {
        const base = 'https://youtu.be/abc?';
        const expected = base + fields.join('&') + '#part';
        const input = base + ['si=tracker', ...fields, 'utm_source=share'].join('&') + '#part';
        expect(cleanSharedLinks('<' + input + '|Watch>')).toEqual([expected]);
        expect(cleanSharedLinks(expected)).toEqual([]);
      }),
    );
  });

  test.each([
    ['x.com/user?a=abc&s=46&t=token', 'x.com/user'],
    ['www.x.com/user?UTM_SOURCE=app&twclid=abc', 'www.x.com/user'],
    ['twitter.com/search?q=swift&ref_src=share&ref_url=abc', 'twitter.com/search?q=swift'],
    ['mobile.twitter.com/user?s=20&lang=en', 'mobile.twitter.com/user?lang=en'],
    ['fxtwitter.com/u/status/42?t=token', 'fxtwitter.com/u/status/42'],
    ['www.instagram.com/p/abc/?igsh=abc&img_index=2', 'www.instagram.com/p/abc/?img_index=2'],
    ['instagram.com/reel/abc/?igshid=abc&igsi=def&stkn=ghi', 'instagram.com/reel/abc/'],
    ['instagram.com/stories/user/1?vrfl=abc&ig_rid=123', 'instagram.com/stories/user/1'],
    ['threads.com/@user/post/abc?xmt=token', 'threads.com/@user/post/abc'],
    ['youtu.be/abc?si=token&t=60#part', 'youtu.be/abc?t=60#part'],
    [
      'youtube.com/watch?v=abc&is=token&list=123&index=5',
      'youtube.com/watch?v=abc&list=123&index=5',
    ],
    ['open.spotify.com/track/abc?si=token', 'open.spotify.com/track/abc'],
    ['facebook.com/story.php?id=1&mibextid=abc&fbclid=def', 'facebook.com/story.php?id=1'],
    [
      'reddit.com/r/test/comments/42?share_id=abc&utm_medium=share',
      'reddit.com/r/test/comments/42',
    ],
    ['linkedin.com/posts/abc?trackingId=123&trk=feed', 'linkedin.com/posts/abc'],
    ['www.tiktok.com/@user/video/42?_r=1&_t=abc', 'www.tiktok.com/@user/video/42'],
  ])('removes only the trackers from %s', (input, expected) => {
    expect(cleanSharedLinks(`https://${input}`)).toEqual([`https://${expected}`]);
    expect(cleanSharedLinks(`https://${expected}`)).toEqual([]);
  });

  test.each([
    ['x.com/user/status/123?WB=abc&s=46', 'x.com/user/status/123'],
    ['x.com/i/web/status/123?AN=abc&lang=en', 'x.com/i/web/status/123'],
    ['twitter.com/user/status/123/video/1?t=45&Dk=abc', 'twitter.com/user/status/123/video/1'],
    ['x.com/user/article/123?M5=abc#part', 'x.com/user/article/123#part'],
    ['vxtwitter.com/user/status/123?5F=abc', 'vxtwitter.com/user/status/123'],
    ['x.com/user/status/123?%=oops', 'x.com/user/status/123'],
  ])('removes the whole query from the X post %s', (input, expected) => {
    expect(cleanSharedLinks(`https://${input}`)).toEqual([`https://${expected}`]);
    expect(cleanSharedLinks(`https://${expected}`)).toEqual([]);
  });

  test('ignores fenced links after an unmatched backtick', () => {
    const text =
      'Use a ` character\n```\n<https://x.com/u?a=abc>\n```\n<https://youtu.be/abc?si=id>';
    expect(cleanSharedLinks(text)).toEqual(['https://youtu.be/abc']);
  });

  test.each([
    ['https://x.com/search?utm_source=app&q=Swift(UI)', 'Swift(UI)'],
    ['(https://x.com/search?utm_source=app&q=Swift(UI)).', 'Swift(UI)'],
    ['https://x.com/search?utm_source=app&q=Swift!', 'Swift!'],
    ['https://x.com/search?utm_source=app&q=Dr.', 'Dr.'],
    ['https://x.com/search?utm_source=app&q=1,2,', '1,2,'],
  ])('preserves query punctuation in %s', (input, query) => {
    expect(cleanSharedLinks(input)).toEqual([`https://x.com/search?q=${query}`]);
  });

  test('excludes sentence punctuation outside a wrapped link', () => {
    expect(cleanSharedLinks('Watch (https://youtu.be/abc?si=id&t=45)!')).toEqual([
      'https://youtu.be/abc?t=45',
    ]);
  });

  test('preserves repeated fields, flags, encoding and fragments', () => {
    const input = '<http://X.com/search?q=a%20b&amp;a=1&amp;q=b+c&amp;flag&amp;a=2#results|search>';
    expect(cleanSharedLinks(input)).toEqual(['http://x.com/search?q=a%20b&q=b+c&flag#results']);
  });

  test('keeps the first occurrence of each cleaned target and ignores link labels', () => {
    const text = [
      'See (x.com/user/status/1?a=abc), <https://instagram.com/p/X?igsh=hi|Photo>.',
      '<https://x.com/user/status/1?s=20> <https://example.com|see https://x.com/other?a=1>',
      'Also https://youtu.be/video?si=abc&t=25.',
    ].join(' ');
    expect(cleanSharedLinks(text)).toEqual([
      'https://x.com/user/status/1',
      'https://instagram.com/p/X',
      'https://youtu.be/video?t=25',
    ]);
  });

  test('skips code, malformed URLs and bad escapes without losing the next link', () => {
    const text = [
      '`<https://x.com/user?a=x>`',
      '```\nhttps://instagram.com/p/X?igsh=abc\n```',
      '<https://x.com:bad/path?a=1> https://x.com/user?%=oops&a=1',
      '<https://x.com/user/status/2?a=ok>',
    ].join('\n');
    expect(cleanSharedLinks(text)).toEqual(['https://x.com/user/status/2']);
  });

  test.each([
    'x.com https://x.com/ <https://instagram.com/>',
    'https://x.com/?a=abc',
    '<https://x.com/i/redirect?t=abc&s=20>',
    'https://x.com/u#fragment?a=abc',
    'https://x.com/u?data=1&si=token',
    'https://x.com/search?q=status/123&f=live',
    'https://x.com/user/status/abc?WB=abc',
    'https://example.com/user/status/123?WB=abc',
    'https://youtube.com/watch?v=abc&t=25&a=keep',
    'https://instagram.com/p/abc/?img_index=3',
    'https://example.com/path?a=1&igsh=2&utm_source=x',
    'https://netflix.com/video?a=1 https://x.com.example.org/path?a=1',
    'https://example.com/?next=https://x.com/u?a=1',
    '<https://user:pass@x.com/u?a=1> ftp://x.com/u?a=1',
  ])('ignores %s', (text) => {
    expect(cleanSharedLinks(text)).toEqual([]);
  });
});
