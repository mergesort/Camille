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

  test.each([
    'hi',
    'hello',
    'hey',
    'howdy',
    'gday',
    "g'day",
    'yo',
    'sup',
    'heya',
    'hola',
    'bonjour',
    'greetings',
    'hello there',
  ])('greets the sender of %s', (word) => {
    const reply = processGreeting(
      word + ' <@U12345678>, how are you?',
      'USER1',
      mockLogger,
      mockConfig,
    );
    expect(reply).toMatch(/back at you <@USER1>/);
    expect(mockLogger.info).toHaveBeenCalled();
  });
  test.each(['hello everyone', 'hi <@U98765432>', '<@U12345678> what is the karma for <@USER2>?'])(
    'ignores %s',
    (message) => {
      expect(processGreeting(message, 'USER1', mockLogger, mockConfig)).toBeUndefined();
    },
  );
});
