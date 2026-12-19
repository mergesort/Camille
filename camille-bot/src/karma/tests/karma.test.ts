import { allFeatures } from '../../shared/config/tests/test-features';
/**
 * Tests for karma functionality
 */

import type { Logger } from '../../shared/logging/logger';
import type { KVStore } from '../../shared/storage/kv-store';
import { processKarmaMessage } from '../karma';
import type { KarmaData } from '../storage';

// Setup constants and mocks at the top
let mockStorage: jest.Mocked<KVStore>;
let mockLogger: jest.Mocked<Logger>;

// Constants for tests
const SENDER_USER_ID = 'U12345';
const TARGET_USER_ID = 'U67890';
const USER_1 = 'UAAAAA';
const USER_2 = 'UBBBBB';
const BOT_ID = 'BOT123';

describe('Karma Module', () => {
  beforeEach(() => {
    // Mock storage
    mockStorage = {
      get: jest.fn(),
      list: jest.fn(),
      set: jest.fn(),
      delete: jest.fn(),
    } as unknown as jest.Mocked<KVStore>;

    // Mock logger with implementation to track initialization
    mockLogger = {
      debug: jest.fn(),
      info: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
    } as unknown as jest.Mocked<Logger>;

    // Reset mockStorage.get to return existing karma data for testing
    mockStorage.get.mockImplementation(async (key: string) => {
      if (key === `karma:${TARGET_USER_ID}`) {
        return { points: 5, lastUpdated: new Date().toISOString() } as KarmaData;
      }
      if (key === `karma:${USER_1}`) {
        return { points: 5, lastUpdated: new Date().toISOString() } as KarmaData;
      }
      if (key === `karma:${USER_2}`) {
        return { points: 10, lastUpdated: new Date().toISOString() } as KarmaData;
      }
      if (key === 'karma:__index') {
        return [TARGET_USER_ID, USER_1, USER_2];
      }
      if (key === 'karma:leaderboard') {
        return [
          { userId: USER_1, karma: { points: 15, lastUpdated: new Date().toISOString() } },
          { userId: USER_2, karma: { points: 10, lastUpdated: new Date().toISOString() } },
          { userId: TARGET_USER_ID, karma: { points: 5, lastUpdated: new Date().toISOString() } },
        ];
      }
      return null;
    });
  });

  describe('Karma Operators', () => {
    test('++ operator should add 1 karma point', async () => {
      const message = `<@${TARGET_USER_ID}> ++`;

      const result = await processKarmaMessage(message, SENDER_USER_ID, mockStorage, mockLogger);

      // Verify response
      expect(result.response).toContain(`<@${TARGET_USER_ID}>`);
      expect(result.response).toContain(`6`);
    });

    test('-- operator should subtract 1 karma point', async () => {
      const message = `<@${TARGET_USER_ID}> --`;

      const result = await processKarmaMessage(message, SENDER_USER_ID, mockStorage, mockLogger);

      // Verify response
      expect(result.response).toContain(`<@${TARGET_USER_ID}>`);
      expect(result.response).toContain(`4`);
    });

    test('+= operator should add multiple karma points', async () => {
      const message = `<@${TARGET_USER_ID}> += 10`;

      const result = await processKarmaMessage(message, SENDER_USER_ID, mockStorage, mockLogger);

      // Verify response
      expect(result.response).toContain(`<@${TARGET_USER_ID}>`);
      expect(result.response).toContain(`15`);
    });

    test('-= operator should subtract multiple karma points', async () => {
      const message = `<@${TARGET_USER_ID}> -= 2`;

      const result = await processKarmaMessage(message, SENDER_USER_ID, mockStorage, mockLogger);

      // Verify response
      expect(result.response).toContain(`<@${TARGET_USER_ID}>`);
      expect(result.response).toContain(`3`);
    });

    test('should respect MAX_KARMA_CHANGE limit', async () => {
      const message = `<@${TARGET_USER_ID}> += 999`;

      const result = await processKarmaMessage(message, SENDER_USER_ID, mockStorage, mockLogger);

      expect(result.response).toContain(`<@${TARGET_USER_ID}>`);
      expect(result.response).toContain(`15`);
    });

    test('multiple + characters should add extra karma points', async () => {
      const message = `<@${TARGET_USER_ID}> +++`;

      const result = await processKarmaMessage(message, SENDER_USER_ID, mockStorage, mockLogger);

      // Verify response (3 plus signs = 2 points, starting from 5 = 7)
      expect(result.response).toContain(`<@${TARGET_USER_ID}>`);
      expect(result.response).toContain(`7`);

      // Verify the correct number of points was used in the storage update
      expect(mockStorage.set).toHaveBeenCalledWith(
        `karma:${TARGET_USER_ID}`,
        expect.objectContaining({ points: 7 }),
      );
    });

    test('multiple - characters should subtract extra karma points', async () => {
      const message = `<@${TARGET_USER_ID}> ----`;

      const result = await processKarmaMessage(message, SENDER_USER_ID, mockStorage, mockLogger);

      // Verify response (4 minus signs = -3 points, starting from 5 = 2)
      expect(result.response).toContain(`<@${TARGET_USER_ID}>`);
      expect(result.response).toContain(`2`);

      // Verify the correct number of points was used in the storage update
      expect(mockStorage.set).toHaveBeenCalledWith(
        `karma:${TARGET_USER_ID}`,
        expect.objectContaining({ points: 2 }),
      );
    });

    test('excessive + characters should be capped at MAX_KARMA_CHANGE', async () => {
      const message = `<@${TARGET_USER_ID}> ++++++++++++++++++`; // 18 plus signs (would be 17 points)

      const result = await processKarmaMessage(message, SENDER_USER_ID, mockStorage, mockLogger);

      // Verify response (capped at 10 points, starting from 5 = 15)
      expect(result.response).toContain(`<@${TARGET_USER_ID}>`);
      expect(result.response).toContain(`15`);

      // Verify the points were capped at MAX_KARMA_CHANGE (10)
      expect(mockStorage.set).toHaveBeenCalledWith(
        `karma:${TARGET_USER_ID}`,
        expect.objectContaining({ points: 15 }),
      );
    });
  });

  describe('Special Cases', () => {
    test('should detect self-karma attempts', async () => {
      const message = `<@${SENDER_USER_ID}> ++`;

      const result = await processKarmaMessage(message, SENDER_USER_ID, mockStorage, mockLogger);

      // Should mark as self-karma attempt
      expect(result.selfKarmaAttempt).toBe(true);

      // Should not call storage.set
      expect(mockStorage.set).not.toHaveBeenCalled();

      // Should not have a response (no message sent)
      expect(result.response).toBeUndefined();
    });

    test('should handle multiple karma operations in one message', async () => {
      const message = `Good job <@${USER_1}> ++ and <@${USER_2}> += 6!`;

      mockStorage.get.mockImplementation(async (key: string) => {
        if (key === `karma:${USER_1}`) {
          return { points: 5, lastUpdated: new Date().toISOString() } as KarmaData;
        } else if (key === `karma:${USER_2}`) {
          return { points: 5, lastUpdated: new Date().toISOString() } as KarmaData;
        }
        return null;
      });

      const result = await processKarmaMessage(message, SENDER_USER_ID, mockStorage, mockLogger);

      expect(result.response).toContain(`<@${USER_1}>`);
      expect(result.response).toContain(`<@${USER_2}>`);
      expect(result.response).toContain(`6`);
      expect(result.response).toContain(`11`);
      expect(result.operations).toHaveLength(2);
    });

    test('should deduplicate multiple operations on the same user', async () => {
      const message = `<@${TARGET_USER_ID}> ++ and <@${TARGET_USER_ID}> ++ and <@${TARGET_USER_ID}> ++`;

      const result = await processKarmaMessage(message, SENDER_USER_ID, mockStorage, mockLogger);

      // Should only apply karma once, not three times
      expect(mockStorage.set).toHaveBeenCalledWith(
        `karma:${TARGET_USER_ID}`,
        expect.objectContaining({ points: 6 }), // 5 + 1 = 6
      );
      expect(result.response).toContain(`<@${TARGET_USER_ID}>`);
      expect(result.response).toContain('6');
    });

    test('should use positive message format for karma increases', async () => {
      const message = `<@${TARGET_USER_ID}> ++`;

      // Mock to return karma data with the lastChange field
      mockStorage.set.mockImplementation(async (key: string, data: any) => {
        if (key === `karma:${TARGET_USER_ID}`) {
          // This will be returned by updateUserKarma
          expect(data.lastChange).toBe(1);
        }
        return undefined;
      });

      const result = await processKarmaMessage(message, SENDER_USER_ID, mockStorage, mockLogger);

      // Should contain a positive message
      expect(result.response).toBeDefined();
      const response = result.response || '';
      expect(response).toContain(`<@${TARGET_USER_ID}>`);

      // Check that the message contains one of the positive phrases
      const containsPositivePhrase =
        response.includes('You rock') ||
        response.includes('Nice job') ||
        response.includes('Awesome');

      expect(containsPositivePhrase).toBe(true);
    });

    test('should use negative message format for karma decreases', async () => {
      const message = `<@${TARGET_USER_ID}> --`;

      // Mock to return karma data with the lastChange field
      mockStorage.set.mockImplementation(async (key: string, data: any) => {
        if (key === `karma:${TARGET_USER_ID}`) {
          // This will be returned by updateUserKarma
          expect(data.lastChange).toBe(-1);
        }
        return undefined;
      });

      const result = await processKarmaMessage(message, SENDER_USER_ID, mockStorage, mockLogger);

      // Should contain a negative message
      expect(result.response).toBeDefined();
      const response = result.response || '';
      expect(response).toContain(`<@${TARGET_USER_ID}>`);

      // Check that the message contains one of the negative phrases
      const containsNegativePhrase =
        response.includes('booooo') ||
        response.includes('Tssss') ||
        response.includes('Sorry, but I have to drop');

      expect(containsNegativePhrase).toBe(true);
    });

    test('should include camillecoin/camillecoins pluralization', async () => {
      // Test with one point (singular)
      mockStorage.get.mockImplementation(async (key: string) => {
        if (key === `karma:${TARGET_USER_ID}`) {
          return { points: 0, lastUpdated: new Date().toISOString() } as KarmaData;
        }
        return null;
      });

      const singlePointMessage = `<@${TARGET_USER_ID}> ++`;
      const singlePointResult = await processKarmaMessage(
        singlePointMessage,
        SENDER_USER_ID,
        mockStorage,
        mockLogger,
      );

      // Should use singular form for exactly 1 point
      expect(singlePointResult.response).toBeDefined();
      if (singlePointResult.response && singlePointResult.response.includes('camillecoin')) {
        expect(singlePointResult.response).toContain('1 camillecoin');
        expect(singlePointResult.response).not.toContain('camillecoins');
      }

      // Test with multiple points (plural)
      mockStorage.get.mockImplementation(async (key: string) => {
        if (key === `karma:${TARGET_USER_ID}`) {
          return { points: 5, lastUpdated: new Date().toISOString() } as KarmaData;
        }
        return null;
      });

      const multiPointMessage = `<@${TARGET_USER_ID}> ++`;
      const multiPointResult = await processKarmaMessage(
        multiPointMessage,
        SENDER_USER_ID,
        mockStorage,
        mockLogger,
      );

      // Should use plural form for multiple points
      expect(multiPointResult.response).toBeDefined();
      if (multiPointResult.response && multiPointResult.response.includes('camillecoin')) {
        expect(multiPointResult.response).toContain('camillecoins');
        expect(multiPointResult.response).not.toContain('1 camillecoin');
      }
    });

    test('should handle decimal numbers in add karma operations by rounding down', async () => {
      const message = `<@${TARGET_USER_ID}> += 11.4`;

      const result = await processKarmaMessage(message, SENDER_USER_ID, mockStorage, mockLogger);

      // Should floor the decimal (11.4 -> 11) and cap at 10 if needed
      expect(mockStorage.set).toHaveBeenCalledWith(
        `karma:${TARGET_USER_ID}`,
        expect.objectContaining({ points: 15 }), // 5 + 10 = 15 (capped at 10)
      );
      expect(result.response).toContain(`<@${TARGET_USER_ID}>`);
      expect(result.response).toContain('15');
    });

    test('should handle decimal numbers in subtract karma operations by rounding down', async () => {
      const message = `<@${TARGET_USER_ID}> -= 2.6`;

      const result = await processKarmaMessage(message, SENDER_USER_ID, mockStorage, mockLogger);

      // Should floor the decimal (2.6 -> 2)
      expect(mockStorage.set).toHaveBeenCalledWith(
        `karma:${TARGET_USER_ID}`,
        expect.objectContaining({ points: 3 }), // 5 - 2 = 3
      );
      expect(result.response).toContain(`<@${TARGET_USER_ID}>`);
      expect(result.response).toContain('3');
    });

    test('should handle zero decimal part in karma operations', async () => {
      const message = `<@${TARGET_USER_ID}> += 5.0`;

      const result = await processKarmaMessage(message, SENDER_USER_ID, mockStorage, mockLogger);

      // 5.0 should be treated as 5
      expect(mockStorage.set).toHaveBeenCalledWith(
        `karma:${TARGET_USER_ID}`,
        expect.objectContaining({ points: 10 }), // 5 + 5 = 10
      );
      expect(result.response).toContain(`<@${TARGET_USER_ID}>`);
      expect(result.response).toContain('10');
    });

    test('should handle IP-like number sequences and not treat them as decimal karma operations', async () => {
      const message = `Check out this IP address: 24.7.0.26`;

      const result = await processKarmaMessage(message, SENDER_USER_ID, mockStorage, mockLogger);

      // Should not match as a karma operation (this is an IP, not a karma command)
      expect(result.operations).toBeUndefined();
      expect(result.response).toBeUndefined();
    });
  });

  describe('Leaderboard', () => {
    const config = {
      slackBotId: BOT_ID,
      features: allFeatures,
      slackCommunityId: 'COMM123',
      apiHost: 'https://example.com',
    };
    const request = () =>
      processKarmaMessage(
        '<@BOT123|camille> leaderboard',
        SENDER_USER_ID,
        mockStorage,
        mockLogger,
        config,
      );

    test.each([{ index: null }, { index: [] }])(
      'reports an empty leaderboard without probing user IDs (%j)',
      async ({ index }) => {
        mockStorage.get.mockResolvedValueOnce(index);
        expect((await request()).response).toContain('currently empty');
        expect(mockStorage.get).toHaveBeenCalledTimes(1);
        expect(mockStorage.set).not.toHaveBeenCalled();
      },
    );

    test('reports a failed leaderboard read instead of showing scores', async () => {
      mockStorage.get.mockRejectedValueOnce(new Error('unavailable'));
      expect((await request()).response).toBe(
        'Sorry, there was an error retrieving the karma leaderboard.',
      );
    });

    test('should handle karma leaderboard request with "@camille leaderboard" format', async () => {
      const message = '<@BOTID|camille> leaderboard';

      // Mock config with matching bot ID
      const mockConfig = {
        slackBotId: 'BOTID',
        features: allFeatures,
        slackCommunityId: 'COMM123',
        apiHost: 'https://example.com',
      };

      // Mock leaderboard data
      mockStorage.get.mockImplementation(async (key: string) => {
        if (key === 'karma:leaderboard') {
          return [
            { userId: USER_1, karma: { points: 15, lastUpdated: new Date().toISOString() } },
            { userId: USER_2, karma: { points: 10, lastUpdated: new Date().toISOString() } },
            { userId: TARGET_USER_ID, karma: { points: 5, lastUpdated: new Date().toISOString() } },
          ];
        }
        if (key === `karma:${TARGET_USER_ID}`) {
          return { points: 5, lastUpdated: new Date().toISOString() } as KarmaData;
        }
        if (key === `karma:${USER_1}`) {
          return { points: 15, lastUpdated: new Date().toISOString() } as KarmaData;
        }
        if (key === `karma:${USER_2}`) {
          return { points: 10, lastUpdated: new Date().toISOString() } as KarmaData;
        }
        return null;
      });

      const result = await processKarmaMessage(
        message,
        SENDER_USER_ID,
        mockStorage,
        mockLogger,
        mockConfig,
      );

      expect(result.response).toBeDefined();
      expect(result.response).toContain('Karma Leaderboard');
    });

    test('should pass the configured Slack token when resolving leaderboard names', async () => {
      const fetchSpy = jest.spyOn(globalThis, 'fetch').mockResolvedValue(
        new Response(
          JSON.stringify({
            ok: true,
            user: { real_name: 'Test User' },
          }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          },
        ),
      );

      mockStorage.get.mockImplementation(async (key: string) => {
        if (key === 'karma:leaderboard') {
          return [{ userId: USER_1, points: 15 }];
        }
        if (key === `karma:${USER_1}`) {
          return { points: 15, lastUpdated: new Date().toISOString() } as KarmaData;
        }
        return null;
      });

      try {
        const result = await processKarmaMessage(
          '<@BOTID|camille> leaderboard',
          SENDER_USER_ID,
          mockStorage,
          mockLogger,
          {
            slackBotId: 'BOTID',
            features: allFeatures,
            slackCommunityId: 'COMM123',
            slackApiToken: 'test-slack-token',
            apiHost: 'https://example.com',
          },
        );

        expect(fetchSpy).toHaveBeenCalledWith(`https://slack.com/api/users.info?user=${USER_1}`, {
          method: 'GET',
          headers: {
            Authorization: 'Bearer test-slack-token',
            'Content-Type': 'application/json',
          },
        });
        expect(result.response).toContain('Test User');
      } finally {
        fetchSpy.mockRestore();
      }
    });
  });

  describe('Bot ID Recognition', () => {
    // Mock config with bot ID
    const mockConfig = {
      slackBotId: BOT_ID,
      features: allFeatures,
      slackCommunityId: 'COMM123',
      apiHost: 'https://example.com',
    };

    test('should process commands directed at the bot', async () => {
      const message = '<@BOT123|camille> leaderboard';

      const result = await processKarmaMessage(
        message,
        SENDER_USER_ID,
        mockStorage,
        mockLogger,
        mockConfig,
      );

      expect(result.response).toBeDefined();
      expect(result.response).toContain('Karma Leaderboard');
    });

    test('should ignore commands directed at other users', async () => {
      const message = '<@SOMEONE_ELSE|user> leaderboard';

      const result = await processKarmaMessage(
        message,
        SENDER_USER_ID,
        mockStorage,
        mockLogger,
        mockConfig,
      );

      // No response since command is not directed at our bot
      expect(result.response).toBeUndefined();
    });

    test('should process karma query directed at the bot', async () => {
      const message = `<@BOT123|camille> karma <@${TARGET_USER_ID}>`;

      const result = await processKarmaMessage(
        message,
        SENDER_USER_ID,
        mockStorage,
        mockLogger,
        mockConfig,
      );

      expect(result.response).toBeDefined();
      expect(result.response).toContain(`<@${TARGET_USER_ID}>`);
      expect(result.response).toContain('karma points');
    });

    test('should ignore karma query directed at other users', async () => {
      const message = `<@SOMEONE_ELSE|user> karma <@${TARGET_USER_ID}>`;

      const result = await processKarmaMessage(
        message,
        SENDER_USER_ID,
        mockStorage,
        mockLogger,
        mockConfig,
      );

      // No response since command is not directed at our bot
      expect(result.response).toBeUndefined();
    });

    test('should detect and process karma operations with bot mention in between', async () => {
      const message = `<@${mockConfig.slackBotId}> please give <@${TARGET_USER_ID}> ++`;

      const result = await processKarmaMessage(
        message,
        SENDER_USER_ID,
        mockStorage,
        mockLogger,
        mockConfig,
      );

      expect(result.response).toContain(`<@${TARGET_USER_ID}>`);
      expect(result.response).toContain(`6`);
      expect(result.operations).toHaveLength(1);
    });
  });
});
