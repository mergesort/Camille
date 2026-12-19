export function parseWebUrl(target: string, allowBareHost = true): URL | undefined {
  if (!target || /[\s\\]/.test(target)) return;
  const absolute = /^https?:\/\//i.test(target);
  if (
    !absolute &&
    (!allowBareHost || /^[a-z][a-z\d+.-]*:\/\//i.test(target) || /^[/@#!]/.test(target))
  )
    return;
  try {
    const url = new URL(absolute ? target : `https://${target}`);
    if (url.username || url.password || !url.hostname.includes('.')) return;
    return url;
  } catch {
    return undefined;
  }
}

export function isBareDomainUrl(url: URL): boolean {
  return /^\/+$/u.test(url.pathname) && !url.search && !url.hash;
}
