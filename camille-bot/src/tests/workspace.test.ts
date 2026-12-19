import { expect, test } from 'vitest';
import { unstable_readConfig } from 'wrangler';
import { allFeatures } from '../shared/config/tests/test-features';

const config = unstable_readConfig({ config: 'wrangler.jsonc' });

test('the workspace defines every feature switch as a boolean', () => {
  const features = config.vars['FEATURES'];
  expect(features).toStrictEqual(
    Object.fromEntries(Object.keys(allFeatures).map((name) => [name, expect.any(Boolean)])),
  );
});

test('the Worker has a Slack team and does not reuse production KV for previews', () => {
  expect(config.vars['SLACK_COMMUNITY_ID']).toMatch(/^T[A-Z0-9]+$/);
  const kv = config.kv_namespaces.find((namespace) => namespace.binding === 'kv');
  expect(kv?.id).toMatch(/^[a-f0-9]{32}$/);
  if (kv?.preview_id !== undefined) {
    expect(kv.preview_id).toMatch(/^[a-f0-9]{32}$/);
    expect(kv.preview_id).not.toBe(kv.id);
  }
});

test('Slack credentials and workspace-specific bot and channel IDs stay out of vars', () => {
  for (const key of [
    'SLACK_API_TOKEN',
    'SLACK_SIGNING_SECRET',
    'SLACK_BOT_ID',
    'LOST_HOURS_CHANNEL_ID',
  ]) {
    expect(Object.hasOwn(config.vars, key), key).toBe(false);
  }
});
