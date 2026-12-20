import { MESSAGE_LINK_REGEX } from '../shared/regex/patterns';
import { stripSlackCode } from '../shared/slack/text';
import { isBareDomainUrl, parseWebUrl } from '../shared/links/url-utils';
import { removeTrackingParameters } from '../shared/links/tracking-parameters';

export function parseHistoryUrl(target: string) {
  const url = parseWebUrl(target.replaceAll('&amp;', '&'));
  if (url) removeTrackingParameters(url, 'history');
  return url;
}

export function extractLinks(text: string): string[] {
  const links = new Set<string>();
  for (const [, target] of stripSlackCode(text).matchAll(MESSAGE_LINK_REGEX)) {
    // Only Slack-wrapped targets belong in link history.
    if (!target) continue;
    const url = parseHistoryUrl(target);
    if (url && !isBareDomainUrl(url)) links.add(target);
  }
  return [...links];
}
