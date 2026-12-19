import { beforeEach, describe, expect, test, vi, type Mocked } from 'vitest';
import { allFeatures } from '../../shared/config/tests/test-features';
import { processHelpCommand } from '../help';
import type { Logger } from '../../shared/logging/logger';
import type { Config } from '../../shared/config/config';

describe('Help Module', () => {
  let mockLogger: Mocked<Logger>;

  beforeEach(() => {
    mockLogger = {
      debug: vi.fn(),
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
    };
  });

  describe('Help Command', () => {
    const emptyConfig = {
      features: allFeatures,
      apiHost: 'https://example.com',
      slackCommunityId: 'T123',
      lostHoursChannelId: 'C123',
    } satisfies Config;

    test('should detect "@camille help" command', () => {
      const message = '<@U12345|camille> help';

      const result = processHelpCommand(message, mockLogger, emptyConfig);

      expect(result).toContain('Available Commands');
      expect(result).toContain('Karma System');
    });

    test('should not detect standalone "help" command', () => {
      const message = 'help';

      const result = processHelpCommand(message, mockLogger, emptyConfig);

      expect(result).toBeUndefined();
    });

    test('should not detect help command within other text', () => {
      const message = 'I need help with something';

      const result = processHelpCommand(message, mockLogger, emptyConfig);

      expect(result).toBeUndefined();
    });

    test('should include all command categories in help message', () => {
      const message = '<@U12345|camille> help';

      const result = processHelpCommand(message, mockLogger, emptyConfig);

      expect(result).toContain('Karma System');
      expect(result).toContain('Help');
      expect(result).toContain('Tips');
    });

    test('help message should include karma commands', () => {
      const message = '<@U12345|camille> help';

      const result = processHelpCommand(message, mockLogger, emptyConfig);

      expect(result).toContain('@username++');
      expect(result).toContain('@username--');
      expect(result).toContain('@username+= N');
      expect(result).toContain('@username-= N');
      expect(result).toContain('karma @username');
    });
  });

  describe('Bot ID Recognition', () => {
    // Mock config with bot ID
    const mockConfig = {
      slackBotId: 'BOT123',
      features: allFeatures,
      slackCommunityId: 'COMM123',
      apiHost: 'https://example.com',
    };

    test('should process help command directed at the bot', () => {
      const message = '<@BOT123|camille> help';

      const result = processHelpCommand(message, mockLogger, mockConfig);

      expect(result).toContain('Available Commands');
    });

    test('should ignore help command directed at other users', () => {
      const message = '<@U98765432|user> help';

      const result = processHelpCommand(message, mockLogger, mockConfig);

      // No response since command is not directed at our bot
      expect(result).toBeUndefined();
    });
  });
});
