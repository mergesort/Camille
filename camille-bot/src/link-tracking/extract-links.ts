import { stripSlackCode, SLACK_FORMATTED_URL_REGEX } from '../shared/regex/patterns';
import { isBareDomainUrl } from '../shared/links/url-utils';

export function extractLinks(text: string): string[] {
  const links = new Set<string>();
  for (const [, url] of stripSlackCode(text).matchAll(SLACK_FORMATTED_URL_REGEX)) {
    if (url && !url.startsWith('@') && !url.startsWith('#') && isIntentionalLink(url)) {
      links.add(url);
    }
  }
  return [...links];
}

function isIntentionalLink(url: string): boolean {
  if (isBareDomainUrl(url)) return false;

  const [domain = '', ...path] = url.split('/');
  if (path.some((part) => part.trim())) return true;
  if (url.includes('?') && url.includes('=')) return true;
  if (url.split('#')[1]) return true;

  const parts = domain.split('.');
  return (parts.length > 2 && parts[0]?.toLowerCase() !== 'www') || /:\d+$/.test(domain);
}
