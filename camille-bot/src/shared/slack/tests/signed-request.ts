import * as crypto from 'node:crypto';

export const SIGNING_SECRET = 'test-signing-secret';

export function createSignedRequest(body: string, overrides: Record<string, string> = {}): Request {
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = `v0=${crypto
    .createHmac('sha256', SIGNING_SECRET)
    .update(`v0:${timestamp}:${body}`)
    .digest('hex')}`;

  return new Request('https://example.com/slack/events', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-slack-request-timestamp': timestamp,
      'x-slack-signature': signature,
      ...overrides,
    },
    body,
  });
}
