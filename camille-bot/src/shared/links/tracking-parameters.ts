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
    // X adds a sharing code to post links under names that keep changing, such as
    // WB or 2N. The path already identifies the post, so drop the whole query.
    dropQuery: /^\/(?:i\/web|\w+)\/(?:status|article)\/\d+(?:\/|$)/,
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

// History has always ignored these campaign fields even on sites where Camille
// doesn't offer a cleaned link. Leave all other fields on those sites alone.
const CAMPAIGN_FIELDS = [
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'utm_id',
];

export function removeTrackingParameters(url: URL, purpose: 'reply' | 'history'): boolean {
  if (!url.search) return false;
  const host = url.hostname.replace(/^www\./, '');
  const service = url.port ? undefined : SERVICES.find(({ hosts }) => hosts.includes(host));
  if (service?.skipPath === url.pathname || (!service && purpose === 'reply')) return false;
  if (service?.dropQuery?.test(url.pathname)) {
    url.search = '';
    return true;
  }

  // Keep the original encoding, order, repeated keys and flags.
  const fields = url.search.slice(1).split('&');
  const kept: string[] = [];
  for (const field of fields) {
    const raw = field.split('=', 1)[0] ?? '';
    let key: string;
    try {
      key = decodeURIComponent(raw);
    } catch {
      // A malformed key makes it unsafe to rewrite any part of this query.
      return false;
    }
    if (!service) {
      if (!CAMPAIGN_FIELDS.includes(key)) kept.push(field);
      continue;
    }
    key = key.toLowerCase();
    if (!key.startsWith('utm_') && !CLICK_IDS.includes(key) && !service.params.includes(key))
      kept.push(field);
  }
  if (kept.length === fields.length) return false;
  url.search = kept.join('&');
  return true;
}
