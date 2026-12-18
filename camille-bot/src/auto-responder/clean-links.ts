import { isBareDomainUrl } from '../shared/links/url-utils';
import { MESSAGE_LINK_REGEX, stripSlackCode } from '../shared/regex/patterns';

// Brave's clean URL rules are the main source for this list. Check them for updates.
// https://github.com/brave/adblock-lists/blob/master/brave-lists/clean-urls.json
//
// Keep short keys specific to each service. For example, YouTube uses t for playback.
const SERVICES = [
  {
    hosts: [
      'x.com',
      'mobile.x.com',
      'twitter.com',
      'mobile.twitter.com',
      'fxtwitter.com',
      'vxtwitter.com',
    ],
    params: ['a', 's', 't', 'cxt', 'ref_src', 'ref_url'],
    // X needs the query string to resolve these redirects.
    skipPath: '/i/redirect',
  },
  {
    hosts: ['instagram.com', 'm.instagram.com'],
    params: ['igsh', 'igshid', 'igsi', 'ig_rid', 'stkn', 'vrfl'],
  },
  {
    hosts: ['youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be'],
    params: ['si', 'is', 'feature', 'pp'],
  },
  { hosts: ['threads.com', 'threads.net'], params: ['xmt', 'igshid'] },
  { hosts: ['open.spotify.com'], params: ['si'] },
  { hosts: ['facebook.com', 'm.facebook.com'], params: ['mibextid', 'rdid'] },
  { hosts: ['reddit.com', 'old.reddit.com'], params: ['share_id', 'ref_source'] },
  { hosts: ['linkedin.com'], params: ['trk', 'trackingid', 'trackingcode', 'rcm'] },
  {
    hosts: ['tiktok.com', 'vm.tiktok.com', 'vt.tiktok.com'],
    params: ['_t', '_r', '_d', 'tt_from', 'share_app_id', 'share_iid'],
  },
];
const CLICK_IDS = ['fbclid', 'gclid', 'msclkid', 'twclid'];

/** Return a link only if we can remove a known tracker and keep a destination. */
function cleanLink(target: string): string | null {
  if (!target.includes('?')) return null;

  try {
    const raw = target.replace(/&amp;/g, '&');
    const url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    if (url.username || url.password || url.port) return null;

    const host = url.hostname.replace(/^www\./, '');
    const service = SERVICES.find(({ hosts }) => hosts.includes(host));
    if (!service || service.skipPath === url.pathname) return null;

    // Filter the original fields so repeated keys, flags and percent escapes stay intact.
    const fields = url.search.slice(1).split('&');
    const kept = fields.filter((field) => {
      const key = decodeURIComponent(field.split('=', 1)[0] ?? '').toLowerCase();
      return !key.startsWith('utm_') && !CLICK_IDS.includes(key) && !service.params.includes(key);
    });
    if (kept.length === fields.length) return null;

    url.search = kept.join('&');
    return isBareDomainUrl(url.href) ? null : url.href;
  } catch {
    // A malformed URL or percent escape must not prevent cleanup of the next link.
    return null;
  }
}

// Only remove a closing delimiter when the surrounding prose opened it.
const CLOSERS: Record<string, string> = { '(': ')', '[': ']', "'": "'", '“': '”', '‘': '’' };

function plainTarget(raw: string, prefix: string): string {
  const closer = CLOSERS[prefix];
  if (closer) {
    const end = raw.lastIndexOf(closer);
    if (end >= 0 && /^[.,!?;:]*$/.test(raw.slice(end + 1))) return raw.slice(0, end);
  }

  // A period or comma can be part of a search term, but not a playback timestamp.
  return raw.replace(/([?&]t=\d+[hms]?)[.,]+$/i, '$1');
}

/** Return distinct cleaned URLs in the order they appear in the message. */
export function cleanSharedLinks(text: string): string[] {
  if (!text.includes('?')) return [];

  const links = new Set<string>();
  const message = stripSlackCode(text);
  for (const [match, slack, plain] of message.matchAll(MESSAGE_LINK_REGEX)) {
    if (!slack && !plain) continue;
    const link = cleanLink(slack ?? plainTarget(plain ?? '', match.charAt(0)));
    if (link) links.add(link);
  }
  return [...links];
}
