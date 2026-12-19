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

    test('should detect "@camille help" command', async () => {
      const message = '<@U12345|camille> help';

      const result = await processHelpCommand(message, mockLogger, emptyConfig);

      expect(result.response).toBeDefined();
      expect(result.response).toContain('Available Commands');
      expect(result.response).toContain('Karma System');
    });

    test('should not detect standalone "help" command', async () => {
      const message = 'help';

      const result = await processHelpCommand(message, mockLogger, emptyConfig);

      expect(result.response).toBeUndefined();
    });

    test('should not detect help command within other text', async () => {
      const message = 'I need help with something';

      const result = await processHelpCommand(message, mockLogger, emptyConfig);

      expect(result.response).toBeUndefined();
    });

    test('should include all command categories in help message', async () => {
      const message = '<@U12345|camille> help';

      const result = await processHelpCommand(message, mockLogger, emptyConfig);

      expect(result.response).toBeDefined();
      expect(result.response).toContain('Karma System');
      expect(result.response).toContain('Help');
      expect(result.response).toContain('Tips');
    });

    test('help message should include karma commands', async () => {
      const message = '<@U12345|camille> help';

      const result = await processHelpCommand(message, mockLogger, emptyConfig);

      expect(result.response).toBeDefined();
      expect(result.response).toContain('@username++');
      expect(result.response).toContain('@username--');
      expect(result.response).toContain('@username+= N');
      expect(result.response).toContain('@username-= N');
      expect(result.response).toContain('karma @username');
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

    test('should process help command directed at the bot', async () => {
      const message = '<@BOT123|camille> help';

      const result = await processHelpCommand(message, mockLogger, mockConfig);

      expect(result.response).toBeDefined();
      expect(result.response).toContain('Available Commands');
    });

    test('should ignore help command directed at other users', async () => {
      const message = '<@SOMEONE_ELSE|user> help';

      const result = await processHelpCommand(message, mockLogger, mockConfig);

      // No response since command is not directed at our bot
      expect(result.response).toBeUndefined();
    });
  });
});
