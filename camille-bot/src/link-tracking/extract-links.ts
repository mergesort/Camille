import { MESSAGE_LINK_REGEX } from '../shared/regex/patterns';
import { stripSlackCode } from '../shared/slack/text';
import { isBareDomainUrl, parseWebUrl } from '../shared/links/url-utils';

export function extractLinks(text: string): string[] {
  const links = new Set<string>();
  for (const [, target] of stripSlackCode(text).matchAll(MESSAGE_LINK_REGEX)) {
    // Only Slack-wrapped targets belong in link history.
    if (!target) continue;
    const url = parseWebUrl(target);
    if (url && !isBareDomainUrl(url)) links.add(target);
  }
  return [...links];
}
