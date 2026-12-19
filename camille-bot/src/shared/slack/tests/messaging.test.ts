import { beforeEach, describe, expect, test, vi } from 'vitest';
/**
 * Slack Messaging Tests
 *
 * Tests for Slack API messaging functions including MissingScopeError handling
 */

import {
  addSlackReaction,
  SlackRejection,
  MissingScopeError,
  getSlackChannelInfo,
  getSlackUserName,
  sendSlackEphemeralMessage,
  sendSlackMessage,
  updateSlackChannelTopic,
} from '../messaging';

// Mock global fetch
const mockFetch = vi.fn<typeof fetch>();
beforeEach(() => {
  vi.stubGlobal('fetch', mockFetch);
});

test('uses the Slack username when the display name is malformed', async () => {
  mockFetch.mockResolvedValueOnce(
    Response.json({ ok: true, user: { real_name: {}, name: 'alex' } }),
  );
  await expect(getSlackUserName('U123', 'test-token')).resolves.toBe('alex');
});

describe('Slack write responses', () => {
  beforeEach(() => {
    mockFetch.mockReset();
    mockFetch.mockResolvedValue(
      new Response(JSON.stringify({ ok: false, error: 'channel_not_found' }), { status: 200 }),
    );
  });

  test('explains the missing scope when Slack rejects a message', async () => {
    mockFetch.mockResolvedValueOnce(Response.json({ ok: false, error: 'missing_scope' }));
    await expect(
      sendSlackMessage({ channel: 'C12345', text: 'hello', token: 'test-token' }),
    ).rejects.toMatchObject({ name: 'MissingScopeError', neededScope: 'chat:write' });
  });

  test('rejects logical chat.postMessage failures returned with HTTP 200', async () => {
    await expect(
      sendSlackMessage({ channel: 'C12345', text: 'hello', token: 'test-token' }),
    ).rejects.toThrow('channel_not_found');
  });

  test('rejects logical chat.postEphemeral failures returned with HTTP 200', async () => {
    await expect(
      sendSlackEphemeralMessage({
        channel: 'C12345',
        text: 'hello',
        user: 'U12345',
        token: 'test-token',
      }),
    ).rejects.toThrow('channel_not_found');
  });

  test('rejects logical reactions.add failures returned with HTTP 200', async () => {
    await expect(
      addSlackReaction({
        channel: 'C12345',
        timestamp: '123.456',
        reaction: 'wave',
        token: 'test-token',
      }),
    ).rejects.toThrow('channel_not_found');
  });
});

describe('MissingScopeError', () => {
  test('should create error with correct properties', () => {
    const error = new MissingScopeError('channels:read', 'listing channels');

    expect(error.name).toBe('MissingScopeError');
    expect(error.neededScope).toBe('channels:read');
    expect(error.operation).toBe('listing channels');
    expect(error.message).toContain('channels:read');
    expect(error.message).toContain('listing channels');
    expect(error.message).toContain('OAuth & Permissions');
  });

  test('should be instanceof Error', () => {
    const error = new MissingScopeError('channels:write.topic', 'updating topic');

    expect(error instanceof Error).toBe(true);
    expect(error instanceof MissingScopeError).toBe(true);
  });

  test('should include reinstall instruction in message', () => {
    const error = new MissingScopeError('channels:read', 'listing channels');

    expect(error.message).toContain('reinstall');
  });
});

describe('getSlackChannelInfo', () => {
  beforeEach(() => {
    mockFetch.mockReset();
  });

  test('should throw MissingScopeError when scope is missing', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({
        ok: false,
        error: 'missing_scope',
        needed: 'channels:read',
      }),
    } as Response);

    await expect(getSlackChannelInfo({ channel: 'C12345', token: 'test-token' })).rejects.toThrow(
      MissingScopeError,
    );
  });

  test('should return channel topic when successful', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({
        ok: true,
        channel: {
          topic: { value: 'Test channel topic' },
        },
      }),
    } as Response);

    const result = await getSlackChannelInfo({
      channel: 'C12345',
      token: 'test-token',
    });

    expect(result.topic).toBe('Test channel topic');
  });

  test('should throw error for other API errors', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({
        ok: false,
        error: 'channel_not_found',
      }),
    } as Response);

    await expect(getSlackChannelInfo({ channel: 'C12345', token: 'test-token' })).rejects.toThrow(
      'Failed to get channel info',
    );
  });
});

describe('updateSlackChannelTopic', () => {
  beforeEach(() => {
    mockFetch.mockReset();
  });

  test('should throw MissingScopeError when channels:write.topic scope is missing', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({
        ok: false,
        error: 'missing_scope',
        needed: 'channels:write.topic',
      }),
    } as Response);

    await expect(
      updateSlackChannelTopic({
        channel: 'C12345',
        topic: 'New topic',
        token: 'test-token',
      }),
    ).rejects.toThrow(MissingScopeError);

    try {
      await updateSlackChannelTopic({
        channel: 'C12345',
        topic: 'New topic',
        token: 'test-token',
      });
    } catch (error) {
      expect(error).toBeInstanceOf(MissingScopeError);
      expect((error as MissingScopeError).neededScope).toBe('channels:write.topic');
    }
  });

  test('should succeed when API returns ok', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({
        ok: true,
      }),
    } as Response);

    await expect(
      updateSlackChannelTopic({
        channel: 'C12345',
        topic: 'New topic',
        token: 'test-token',
      }),
    ).resolves.toBeUndefined();
  });

  test('should throw error for other API errors', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({
        ok: false,
        error: 'not_in_channel',
      }),
    } as Response);

    await expect(
      updateSlackChannelTopic({
        channel: 'C12345',
        topic: 'New topic',
        token: 'test-token',
      }),
    ).rejects.toBeInstanceOf(SlackRejection);
  });

  test('should use fallback scope when needed field is not provided', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({
        ok: false,
        error: 'missing_scope',
        // No 'needed' field
      }),
    } as Response);

    await expect(
      updateSlackChannelTopic({
        channel: 'C12345',
        topic: 'New topic',
        token: 'test-token',
      }),
    ).rejects.toMatchObject({ name: 'MissingScopeError', neededScope: 'channels:write.topic' });
  });
});

test('does not treat an HTTP failure as a successful topic update', async () => {
  mockFetch.mockResolvedValueOnce(Response.json({ ok: true }, { status: 503 }));
  await expect(
    updateSlackChannelTopic({ channel: 'C123', topic: 'changed', token: 'test' }),
  ).rejects.toThrow('HTTP 503');
});
