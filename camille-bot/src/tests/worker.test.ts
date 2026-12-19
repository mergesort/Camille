import { execFileSync } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Miniflare, Response as WorkerResponse } from 'miniflare';
import { beforeAll, expect, test } from 'vitest';
import { allFeatures } from '../shared/config/tests/test-features';
import { unstable_readConfig } from 'wrangler';

const secret = randomBytes(32).toString('hex');
const endpoint = 'https://camille.test/slack/events';
let worker: Miniflare;

function bundle() {
  const dir = mkdtempSync(join(tmpdir(), 'camille-test-'));
  try {
    execFileSync('wrangler', ['deploy', '--dry-run', '--outdir', dir], {
      env: { ...process.env, WRANGLER_SEND_METRICS: 'false' },
    });
    return readFileSync(join(dir, 'index.js'), 'utf8');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

beforeAll(() => {
  const config = unstable_readConfig({ config: 'wrangler.jsonc' });
  if (!config.compatibility_date) throw new Error('Missing Worker compatibility date');
  worker = new Miniflare({
    cf: false,
    enableDevRegistry: false,
    workers: [
      {
        config: {
          name: 'camille',
          compatibilityDate: config.compatibility_date,
          compatibilityFlags: config.compatibility_flags,
          manifest: {
            mainModule: 'index.js',
            modules: { 'index.js': { type: 'esm', contents: bundle() } },
          },
          env: {
            kv: { type: 'kv' },
            FEATURES: { type: 'json', value: { ...allFeatures } },
            SLACK_COMMUNITY_ID: { type: 'text', value: 'TLOCAL' },
            SLACK_SIGNING_SECRET: { type: 'text', value: secret },
            SLACK_API_TOKEN: { type: 'text', value: 'test-only' },
          },
        },
        dev: { outboundService: { type: 'fetcher', handler: () => WorkerResponse.error() } },
      },
    ],
  });
  return () => worker.dispose();
}, 30000);

function post(payload: unknown, suffix = '') {
  const body = JSON.stringify(payload);
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = createHmac('sha256', secret)
    .update(['v0', timestamp, body].join(':'))
    .digest('hex');
  return worker.dispatchFetch(endpoint, {
    method: 'POST',
    body: body + suffix,
    headers: { 'x-slack-request-timestamp': timestamp, 'x-slack-signature': 'v0=' + signature },
  });
}

test('verifies the original request bytes before answering a Slack challenge', async () => {
  const challenge = { type: 'url_verification', challenge: 'hello' };
  expect((await post(challenge, ' ')).status).toBe(401);
  expect(await (await post(challenge)).json()).toEqual({ challenge: 'hello' });
});

test('rejects signed callbacks from another workspace', async () => {
  expect(
    (await post({ type: 'event_callback', team_id: 'TOTHER', event: { type: 'message' } })).status,
  ).toBe(403);
});

test('persists a signed message in Worker KV after acknowledging it', async () => {
  const seconds = Math.floor(Date.now() / 1000) - 5;
  const ts = seconds + '.123456';
  const url = 'https://example.org/article';
  const event = { type: 'message', channel: 'C12345', user: 'U12345', ts, text: '<' + url + '>' };
  const response = await post({ type: 'event_callback', team_id: 'TLOCAL', event });
  expect(response.status).toBe(200);
  const { kv } = await worker.getBindings<Pick<Cloudflare.Env, 'kv'>>();
  const shares = async () => (await kv.list({ prefix: 'link:' })).keys;
  await expect.poll(shares).toHaveLength(1);
  const [key] = await shares();
  if (!key) throw new Error('Missing share');
  expect(key.expiration).toBe(seconds + 7 * 86400);
  expect(await kv.get(key.name, 'json')).toMatchObject({
    url,
    channelId: event.channel,
    userId: event.user,
    messageId: ts,
  });
});
