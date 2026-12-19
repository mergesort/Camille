import { beforeEach, describe, expect, test } from 'vitest';
import { getUserKarma, setUserKarma, updateUserKarma, getKarmaLeaderboard } from '../storage';
import { createMockStore } from '../../shared/storage/tests/mock-store';

describe('Karma Storage', () => {
  // Mock KVStore
  let mockStorage: ReturnType<typeof createMockStore>;

  // Test user IDs
  const USER_1 = 'U12345';
  const USER_2 = 'U67890';
  const USER_3 = 'U11111';

  beforeEach(() => {
    // Setup mock
    mockStorage = createMockStore();

    // Default behavior
    mockStorage.get.mockImplementation(async (key: string) => {
      if (key === 'karma:leaderboard') {
        return []; // Return empty array for leaderboard by default
      }
      return null;
    });
    mockStorage.set.mockResolvedValue(undefined);
  });

  describe('getUserKarma', () => {
    test('should return null for users with no karma', async () => {
      mockStorage.get.mockResolvedValue(null);

      const result = await getUserKarma(USER_1, mockStorage);

      expect(mockStorage.get).toHaveBeenCalledWith(`karma:${USER_1}`);
      expect(result).toBeNull();
    });

    test('should return karma data for users with karma', async () => {
      const mockKarma = { points: 42, lastUpdated: new Date().toISOString() };
      mockStorage.get.mockResolvedValue(mockKarma);

      const result = await getUserKarma(USER_1, mockStorage);

      expect(mockStorage.get).toHaveBeenCalledWith(`karma:${USER_1}`);
      expect(result).toEqual(mockKarma);
    });
  });

  describe('setUserKarma', () => {
    test('refuses unsafe totals before writing the score', async () => {
      mockStorage.get.mockResolvedValueOnce({ points: Number.MAX_SAFE_INTEGER });
      await expect(updateUserKarma(USER_1, 1, USER_2, mockStorage)).rejects.toThrow(
        'Invalid karma score',
      );
      await expect(setUserKarma(USER_1, NaN, USER_2, mockStorage)).rejects.toThrow(
        'Invalid karma score',
      );
      expect(mockStorage.set).not.toHaveBeenCalled();
    });

    test('should store karma data for a user', async () => {
      const points = 42;
      const updatedBy = 'U98765';

      await setUserKarma(USER_1, points, updatedBy, mockStorage);

      expect(mockStorage.set).toHaveBeenCalledWith(
        `karma:${USER_1}`,
        expect.objectContaining({
          points,
          updatedBy,
          lastUpdated: expect.any(String),
        }),
      );
    });
  });

  describe('updateUserKarma', () => {
    test('should update karma points for a user', async () => {
      const initialKarma = { points: 5, lastUpdated: new Date().toISOString() };
      mockStorage.get.mockImplementation(async (key: string) => {
        if (key === `karma:${USER_1}`) {
          return initialKarma;
        }
        return null;
      });

      const result = await updateUserKarma(USER_1, 3, 'U98765', mockStorage);

      expect(result.points).toBe(8);
      expect(result.updatedBy).toBe('U98765');
      expect(mockStorage.set).toHaveBeenCalledWith(
        `karma:${USER_1}`,
        expect.objectContaining({
          points: 8,
          updatedBy: 'U98765',
          lastUpdated: expect.any(String),
        }),
      );
    });

    test('should initialize karma for new users', async () => {
      mockStorage.get.mockResolvedValue(null);

      const result = await updateUserKarma(USER_1, 5, 'U98765', mockStorage);

      expect(result.points).toBe(5);
      expect(result.updatedBy).toBe('U98765');
    });
  });

  describe('getKarmaLeaderboard', () => {
    test('ranks current scores before applying the limit and skips missing users', async () => {
      const scores = new Map([
        [USER_1, 42],
        [USER_2, 37],
        [USER_3, 21],
      ]);
      mockStorage.get.mockImplementation(async (key: string) => {
        if (key === 'karma:leaderboard')
          return [
            { userId: 'UMISSING', points: 99 },
            { userId: USER_3, points: 90 },
            { userId: USER_2, points: 60 },
            { userId: USER_1, points: 1 },
          ];
        const points = scores.get(key.slice('karma:'.length));
        return points === undefined ? null : { points, lastUpdated: '2026-01-01T00:00:00Z' };
      });
      const all = await getKarmaLeaderboard(mockStorage);
      expect(all.map(({ userId, karma }) => [userId, karma.points])).toEqual([
        [USER_1, 42],
        [USER_2, 37],
        [USER_3, 21],
      ]);
      const top = await getKarmaLeaderboard(mockStorage, 2);
      expect(top.map((entry) => entry.userId)).toEqual([USER_1, USER_2]);
    });

    test.each([
      { value: { corrupted: true } },
      { value: [null] },
      { value: [{}] },
      { value: [{ userId: 'bad id' }] },
      { value: [{ userId: USER_1 }, { userId: USER_1 }] },
    ])('rejects malformed leaderboard $value', async ({ value }) => {
      mockStorage.get.mockResolvedValueOnce(value);
      await expect(getKarmaLeaderboard(mockStorage)).rejects.toThrow('Invalid karma leaderboard');
    });

    test('rejects a corrupt stored score', async () => {
      mockStorage.get
        .mockResolvedValueOnce([{ userId: USER_1 }])
        .mockResolvedValueOnce({ points: '42' });
      await expect(getKarmaLeaderboard(mockStorage)).rejects.toThrow('Invalid karma score');
    });
  });
});
