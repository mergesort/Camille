/**
 * Karma Storage
 *
 * Handles persistence of karma points for users
 */

import type { KVStore } from '../shared/storage/kv-store';

// Prefix for karma keys in storage
export const KARMA_KEY_PREFIX = 'karma:';

// Interface for karma data
export interface KarmaData {
  points: number;
  lastUpdated: string; // ISO date string
  updatedBy?: string | undefined; // User ID who last updated
  lastChange?: number; // Amount of last change (positive or negative)
}

// Interface for leaderboard entry
interface LeaderboardEntry {
  userId: string;
  points: number;
}

/**
 * Get karma points for a user
 */
export async function getUserKarma(userId: string, storage: KVStore): Promise<KarmaData | null> {
  const score = await storage.get<KarmaData>(`${KARMA_KEY_PREFIX}${userId}`);
  if (score !== null && !Number.isSafeInteger(score.points)) throw new Error('Invalid karma score');
  return score;
}

/**
 * Set karma points for a user
 */
export async function setUserKarma(
  userId: string,
  points: number,
  updatedBy: string | undefined,
  storage: KVStore,
): Promise<void> {
  if (!Number.isSafeInteger(points)) throw new Error('Invalid karma score');
  const karma: KarmaData = {
    points,
    lastUpdated: new Date().toISOString(),
    updatedBy,
  };

  await storage.set(`${KARMA_KEY_PREFIX}${userId}`, karma);
}

/**
 * Update karma points for a user
 */
export async function updateUserKarma(
  userId: string,
  changeAmount: number,
  updatedBy: string | undefined,
  storage: KVStore,
): Promise<KarmaData> {
  const current = await getUserKarma(userId, storage);
  const newPoints = (current?.points ?? 0) + changeAmount;
  if (!Number.isSafeInteger(newPoints)) throw new Error('Invalid karma score');
  const updatedKarma: KarmaData = {
    points: newPoints,
    lastUpdated: new Date().toISOString(),
    updatedBy,
    lastChange: changeAmount,
  };

  await storage.set(`${KARMA_KEY_PREFIX}${userId}`, updatedKarma);

  return updatedKarma;
}

/**
 * Top leaderboard key and size
 */
const LEADERBOARD_KEY = 'karma:leaderboard';
const LEADERBOARD_SIZE = 20; // Store more than we need to display

async function readLeaderboard(storage: KVStore) {
  const leaderboard = await storage.get<LeaderboardEntry[]>(LEADERBOARD_KEY);
  if (leaderboard === null) return [];
  if (
    !Array.isArray(leaderboard) ||
    leaderboard.length > LEADERBOARD_SIZE ||
    leaderboard.some(
      (entry) => typeof entry?.userId !== 'string' || !/^[A-Z0-9]+$/i.test(entry.userId),
    ) ||
    new Set(leaderboard.map((entry) => entry.userId)).size !== leaderboard.length
  ) {
    throw new Error('Invalid karma leaderboard');
  }

  return leaderboard;
}

// Write the shared index once, after all of this message's score writes settle.
export async function updateKarmaLeaderboard(
  changes: ReadonlyMap<string, KarmaData>,
  storage: KVStore,
) {
  const leaderboard = await readLeaderboard(storage);
  const scores = new Map(leaderboard.map(({ userId, points }) => [userId, points]));
  for (const [id, score] of changes) scores.set(id, score.points);
  const entries = Array.from(scores, ([userId, points]) => ({ userId, points }));
  if (entries.some((entry) => !Number.isSafeInteger(entry.points)))
    throw new Error('Invalid karma leaderboard');
  entries.sort((a, b) => b.points - a.points);
  await storage.set(LEADERBOARD_KEY, entries.slice(0, LEADERBOARD_SIZE));
}

/**
 * Get karma leaderboard
 */
export async function getKarmaLeaderboard(
  storage: KVStore,
  limit: number = 10,
): Promise<Array<{ userId: string; karma: KarmaData }>> {
  const leaderboard = await readLeaderboard(storage);
  const results: Array<{ userId: string; karma: KarmaData }> = [];
  for (const { userId } of leaderboard) {
    const karma = await getUserKarma(userId, storage);
    if (karma === null) continue;
    results.push({ userId, karma });
  }
  return results.sort((a, b) => b.karma.points - a.karma.points).slice(0, limit);
}
