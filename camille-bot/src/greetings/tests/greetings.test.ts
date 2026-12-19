import { beforeEach, describe, expect, test, vi } from 'vitest';
import { allFeatures } from '../../shared/config/tests/test-features';
/**
 * Tests for the greetings module
 */

import { processGreeting } from '../greetings';
import type { Logger } from '../../shared/logging/logger';
import type { Config } from '../../shared/config/config';

// Mock logger
const mockLogger: Logger = {
  debug: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
};

// Mock config with a bot ID
const mockConfig: Config = {
  apiHost: 'https://example.com',
  slackApiToken: 'test-token',
  slackSigningSecret: 'test-secret',
  slackBotId: 'U12345678',
  features: allFeatures,
  slackCommunityId: 'T12345678',
};

describe('Greetings Module', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('processGreeting', () => {
    test('should recognize a direct greeting to the bot', async () => {
      const result = await processGreeting('hi <@U12345678>', 'USER1', mockLogger, mockConfig);

      expect(result.isGreeting).toBe(true);
      expect(result.response).toMatch(/back at you <@USER1>/);
      expect(result.shouldAddReaction).toBe(true);
      expect(mockLogger.info).toHaveBeenCalled();
    });

    test('should recognize a greeting with the bot mentioned', async () => {
      const result = await processGreeting(
        'hello there <@U12345678>, how are you?',
        'USER1',
        mockLogger,
        mockConfig,
      );

      expect(result.isGreeting).toBe(true);
      expect(result.response).toMatch(/back at you <@USER1>/);
      expect(result.shouldAddReaction).toBe(true);
    });

    test.each(['hello everyone', 'hi <@U98765432>'])(
      'ignores greetings without a bot mention in %s',
      async (message) => {
        const result = await processGreeting(message, 'USER1', mockLogger, mockConfig);

        expect(result.isGreeting).toBe(false);
        expect(result.response).toBeNull();
        expect(result.shouldAddReaction).toBe(false);
      },
    );

    test('should ignore messages to the bot without greetings', async () => {
      const result = await processGreeting(
        '<@U12345678> what is the karma for <@USER2>?',
        'USER1',
        mockLogger,
        mockConfig,
      );

      expect(result.isGreeting).toBe(false);
      expect(result.response).toBeNull();
      expect(result.shouldAddReaction).toBe(false);
    });

    test('should recognize different greeting words', async () => {
      const greetings = [
        'hi <@U12345678>',
        'hello <@U12345678>',
        'hey <@U12345678>',
        'howdy <@U12345678>',
        'gday <@U12345678>',
        "g'day <@U12345678>",
        'yo <@U12345678>',
        'sup <@U12345678>',
        'heya <@U12345678>',
        'hola <@U12345678>',
        'bonjour <@U12345678>',
      ];

      for (const greeting of greetings) {
        const result = await processGreeting(greeting, 'USER1', mockLogger, mockConfig);

        expect(result.isGreeting).toBe(true);
        expect(result.response).toMatch(/back at you <@USER1>/);
        expect(result.shouldAddReaction).toBe(true);
      }
    });
  });
});
