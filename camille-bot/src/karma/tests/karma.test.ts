import { beforeEach, describe, expect, test, vi, type Mocked } from 'vitest';
import * as fc from 'fast-check';
import { parseKarmaOperations } from '../commands';
import { allFeatures } from '../../shared/config/tests/test-features';

import type { Logger } from '../../shared/logging/logger';
import { createMockStore } from '../../shared/storage/tests/mock-store';
import { processKarmaMessage } from '../karma';

let mockStorage: ReturnType<typeof createMockStore>;
let mockLogger: Mocked<Logger>;

const SENDER_USER_ID = 'U12345';
const TARGET_USER_ID = 'U67890';
const USER_1 = 'UAAAAA';
const USER_2 = 'UBBBBB';
const BOT_ID = 'BOT123';

describe('Karma Module', () => {
  beforeEach(() => {
    mockStorage = createMockStore();

    mockLogger = {
      debug: vi.fn(),
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
    };

    mockStorage.get.mockImplementation(async (key: string) => {
      if (key === `karma:${TARGET_USER_ID}`) {
        return { points: 5, lastUpdated: new Date().toISOString() };
      }
      if (key === `karma:${USER_1}`) {
        return { points: 5, lastUpdated: new Date().toISOString() };
      }
      if (key === `karma:${USER_2}`) {
        return { points: 10, lastUpdated: new Date().toISOString() };
      }

      if (key === 'karma:leaderboard') {
        return [
          { userId: USER_1, points: 15 },
          { userId: USER_2, points: 10 },
          { userId: TARGET_USER_ID, points: 5 },
        ];
      }
      return null;
    });
  });

  describe('Karma Operators', () => {
    test('a malformed amount never masks a valid award for the same recipient', async () => {
      const digits = fc.nat({ max: 999 });
      await fc.assert(
        fc.property(
          digits,
          digits,
          digits,
          fc.constantFrom('+=', '-='),
          fc.boolean(),
          (a, b, c, op, labeled) => {
            const target = labeled ? '<@U67890|alex>' : '<@U67890>';
            const message = `${target} ${op} ${a}.${b}.${c} and <@U67890> -= 3!`;
            expect(parseKarmaOperations(message, SENDER_USER_ID).operations).toEqual([
              { targetUserId: TARGET_USER_ID, change: -3 },
            ]);
          },
        ),
      );
    });

    test.each(['+= 1.2.3', '-= 2.6.7', '+= 1,2', '-= 3e2', '+= 2abc'])(
      'ignores malformed amounts in %s',
      async (operation) => {
        const result = await processKarmaMessage(
          `<@${TARGET_USER_ID}> ${operation}`,
          SENDER_USER_ID,
          mockStorage,
          mockLogger,
        );
        expect(result.response).toBeUndefined();
        expect(mockStorage.set).not.toHaveBeenCalled();
      },
    );

    test.each([
      ['++', 6],
      ['--', 4],
      ['+= 10', 15],
      ['-= 2', 3],
      ['+++', 7],
      ['----', 2],
      ['+= 999', 15],
      ['++++++++++++++++++', 15],
      ['+= 11.4', 15],
      ['-= 2.6', 3],
      ['+= 5.0', 10],
      ['+= 2.9', 7],
      ['+= 1.99999999999999999', 6],
    ])('applies %s to a score of 5 and reports %i', async (operator, points) => {
      const result = await processKarmaMessage(
        `<@${TARGET_USER_ID}> ${operator}`,
        SENDER_USER_ID,
        mockStorage,
        mockLogger,
      );
      expect(mockStorage.set).toHaveBeenCalledWith(
        `karma:${TARGET_USER_ID}`,
        expect.objectContaining({ points }),
      );
      expect(result.response).toContain(`<@${TARGET_USER_ID}>`);
      expect(result.response).toMatch(new RegExp(` ${points}\\b`));
    });
  });

  describe('Special Cases', () => {
    test('awards a teammate mentioned before a self-award and flags the self-award', async () => {
      const result = await processKarmaMessage(
        `<@${TARGET_USER_ID}> ++ and <@${SENDER_USER_ID}> ++`,
        SENDER_USER_ID,
        mockStorage,
        mockLogger,
      );
      expect(result.selfKarmaAttempt).toBe(true);
      expect(mockStorage.set).toHaveBeenCalledWith(
        `karma:${TARGET_USER_ID}`,
        expect.objectContaining({ points: 6 }),
      );
      expect(mockStorage.set).not.toHaveBeenCalledWith(
        `karma:${SENDER_USER_ID}`,
        expect.anything(),
      );
    });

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
          return { points: 5, lastUpdated: new Date().toISOString() };
        } else if (key === `karma:${USER_2}`) {
          return { points: 5, lastUpdated: new Date().toISOString() };
        }
        return null;
      });

      const result = await processKarmaMessage(message, SENDER_USER_ID, mockStorage, mockLogger);

      expect(result.response).toContain(`<@${USER_1}>`);
      expect(result.response).toContain(`<@${USER_2}>`);
      expect(result.response).toMatch(/ 6\b/);
      expect(result.response).toMatch(/ 11\b/);
      expect(result.operations).toHaveLength(2);
      expect(mockStorage.set.mock.calls.filter(([key]) => key === 'karma:leaderboard')).toEqual([
        [
          'karma:leaderboard',
          [
            { userId: USER_2, points: 11 },
            { userId: USER_1, points: 6 },
          ],
        ],
      ]);
    });

    test('refreshes the index without losing other recipients or writing duplicates', async () => {
      await processKarmaMessage('<@U67890>++', SENDER_USER_ID, mockStorage, mockLogger);
      expect(mockStorage.set).toHaveBeenCalledWith('karma:leaderboard', [
        { userId: USER_1, points: 15 },
        { userId: USER_2, points: 10 },
        { userId: TARGET_USER_ID, points: 6 },
      ]);
    });

    test('does not promise an unchanged score when KV fails to confirm a write', async () => {
      mockStorage.set.mockRejectedValueOnce(new Error('timeout'));
      const result = await processKarmaMessage(
        '<@U67890>++',
        SENDER_USER_ID,
        mockStorage,
        mockLogger,
      );
      expect(result.response).toContain('Check the scores before trying again');
      expect(mockStorage.set).toHaveBeenCalledTimes(1);
    });

    test('keeps a confirmed score when the leaderboard write fails', async () => {
      mockStorage.set.mockImplementation(async (key) => {
        if (key === 'karma:leaderboard') throw new Error('unavailable');
      });
      const result = await processKarmaMessage(
        '<@U67890>++',
        SENDER_USER_ID,
        mockStorage,
        mockLogger,
      );
      expect(result.response).toContain('<@U67890>');
      expect(result.response).toMatch(/ 6\b/);
      expect(mockLogger.error).toHaveBeenCalledWith(
        'Failed to update karma leaderboard',
        expect.any(Error),
      );
    });

    test('does not overwrite a malformed score or lose a valid sibling award', async () => {
      mockStorage.get
        .mockResolvedValueOnce({ points: '5' })
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce([]);
      const result = await processKarmaMessage(
        '<@U67890>++ <@UAAAAA>++',
        SENDER_USER_ID,
        mockStorage,
        mockLogger,
      );
      expect(result.response).toContain('<@UAAAAA>');
      expect(result.response).not.toContain('<@U67890>');
      expect(result.response).toContain('Check the scores before trying again');
      expect(mockLogger.debug).toHaveBeenCalledWith('Finished karma adjustments', {
        requestedCount: 2,
        appliedCount: 1,
      });
      expect(mockStorage.set.mock.calls.map(([key]) => key)).toEqual([
        'karma:UAAAAA',
        'karma:leaderboard',
      ]);
      expect(mockStorage.set).toHaveBeenCalledWith('karma:leaderboard', [
        { userId: USER_1, points: 1 },
      ]);
    });

    test('should deduplicate multiple operations on the same user', async () => {
      const message = `<@${TARGET_USER_ID}> ++ and <@${TARGET_USER_ID}> ++ and <@${TARGET_USER_ID}> ++`;

      const result = await processKarmaMessage(message, SENDER_USER_ID, mockStorage, mockLogger);

      const scoreWrites = mockStorage.set.mock.calls.filter(
        ([key]) => key === `karma:${TARGET_USER_ID}`,
      );
      expect(scoreWrites).toEqual([
        [`karma:${TARGET_USER_ID}`, expect.objectContaining({ points: 6 })],
      ]);
      expect(result.response).toContain(`<@${TARGET_USER_ID}>`);
      expect(result.response).toMatch(/ 6\b/);
    });

    test.each([
      { operator: '++', change: 1, phrase: /You rock|Nice job|Awesome/ },
      { operator: '--', change: -1, phrase: /booooo|Tssss|Sorry, but I have to drop/ },
    ])(
      'matches the reply to the stored change for $operator',
      async ({ operator, change, phrase }) => {
        const result = await processKarmaMessage(
          '<@' + TARGET_USER_ID + '> ' + operator,
          SENDER_USER_ID,
          mockStorage,
          mockLogger,
        );
        expect(mockStorage.set).toHaveBeenCalledWith(
          'karma:' + TARGET_USER_ID,
          expect.objectContaining({ lastChange: change }),
        );
        expect(result.response).toContain('<@' + TARGET_USER_ID + '>');
        expect(result.response).toMatch(phrase);
      },
    );

    test.each([
      ['-= 4', '1 camillecoin.'],
      ['++', '6 camillecoins.'],
    ])('formats the coin count after %s as %s', async (operator, phrase) => {
      vi.spyOn(Math, 'random').mockReturnValue(0.99);
      const result = await processKarmaMessage(
        `<@${TARGET_USER_ID}> ${operator}`,
        SENDER_USER_ID,
        mockStorage,
        mockLogger,
      );
      expect(result.response).toContain(phrase);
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
            { userId: USER_1, points: 15 },
            { userId: USER_2, points: 10 },
            { userId: TARGET_USER_ID, points: 5 },
          ];
        }
        if (key === `karma:${TARGET_USER_ID}`) {
          return { points: 5, lastUpdated: new Date().toISOString() };
        }
        if (key === `karma:${USER_1}`) {
          return { points: 15, lastUpdated: new Date().toISOString() };
        }
        if (key === `karma:${USER_2}`) {
          return { points: 10, lastUpdated: new Date().toISOString() };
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
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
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
          return { points: 15, lastUpdated: new Date().toISOString() };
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

    test.each(['leaderboard', `karma <@${TARGET_USER_ID}>`])(
      'ignores %s addressed to another user',
      async (command) => {
        const result = await processKarmaMessage(
          `<@U98765432|user> ${command}`,
          SENDER_USER_ID,
          mockStorage,
          mockLogger,
          mockConfig,
        );
        expect(result.response).toBeUndefined();
        expect(mockStorage.get).not.toHaveBeenCalled();
        expect(mockStorage.set).not.toHaveBeenCalled();
      },
    );

    test.each([
      [TARGET_USER_ID, 5],
      [USER_2, 10],
    ])('reports the stored score for %s', async (target, points) => {
      const result = await processKarmaMessage(
        `<@${BOT_ID}|camille> karma <@${target}>`,
        SENDER_USER_ID,
        mockStorage,
        mockLogger,
        mockConfig,
      );

      expect(result.response).toContain(`<@${target}> has ${points} karma points`);
      expect(mockStorage.set).not.toHaveBeenCalled();
    });

    test('a score query followed by an operator stays read-only', async () => {
      const result = await processKarmaMessage(
        '<@BOT123> karma <@U67890|alex> ++',
        SENDER_USER_ID,
        mockStorage,
        mockLogger,
        mockConfig,
      );
      expect(result.response).toContain('<@U67890> has 5 karma points');
      expect(mockStorage.set).not.toHaveBeenCalled();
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
      expect(result.response).toMatch(/ 6\b/);
      expect(result.operations).toHaveLength(1);
    });
  });
});
