import { removeTrackingParameters } from '../shared/links/tracking-parameters';
import { isBareDomainUrl, parseWebUrl } from '../shared/links/url-utils';
import { MESSAGE_LINK_REGEX } from '../shared/regex/patterns';
import { stripSlackCode } from '../shared/slack/text';

function cleanLink(target: string): string | null {
  if (!target.includes('?')) return null;
  const url = parseWebUrl(target.replaceAll('&amp;', '&'));
  if (!url || !removeTrackingParameters(url, 'reply') || isBareDomainUrl(url)) return null;
  return url.href;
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
