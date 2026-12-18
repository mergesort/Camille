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
  return await storage.get<KarmaData>(`${KARMA_KEY_PREFIX}${userId}`);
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
  // Get current karma
  const currentKarma = (await getUserKarma(userId, storage)) || {
    points: 0,
    lastUpdated: new Date().toISOString(),
  };

  // Update points
  const newPoints = currentKarma.points + changeAmount;

  // Store updated karma
  const updatedKarma: KarmaData = {
    points: newPoints,
    lastUpdated: new Date().toISOString(),
    updatedBy,
    lastChange: changeAmount,
  };

  await storage.set(`${KARMA_KEY_PREFIX}${userId}`, updatedKarma);

  // Update the leaderboard if this user might be in the top
  await updateKarmaLeaderboard(userId, updatedKarma, storage);

  return updatedKarma;
}

/**
 * Top leaderboard key and size
 */
const LEADERBOARD_KEY = 'karma:leaderboard';
const LEADERBOARD_SIZE = 20; // Store more than we need to display

/**
 * Update the karma leaderboard with a user's new score
 */
async function updateKarmaLeaderboard(
  userId: string,
  karma: KarmaData,
  storage: KVStore,
): Promise<void> {
  try {
    // Get the current leaderboard
    const leaderboard = (await storage.get<LeaderboardEntry[]>(LEADERBOARD_KEY)) || [];

    // Ensure leaderboard is an array
    if (!Array.isArray(leaderboard)) {
      throw new Error('Leaderboard data is corrupted');
    }

    // Find if the user is already in the leaderboard
    const user = leaderboard.find((entry) => entry.userId === userId);

    if (user) {
      // Update the user's score
      user.points = karma.points;
    } else {
      // Add the user to the leaderboard
      leaderboard.push({ userId, points: karma.points });
    }

    // Sort by points (highest first) and limit size
    const sortedLeaderboard = leaderboard
      .sort((a, b) => b.points - a.points)
      .slice(0, LEADERBOARD_SIZE);

    // Save the updated leaderboard
    await storage.set(LEADERBOARD_KEY, sortedLeaderboard);
  } catch {
    console.error('Error updating karma leaderboard');
  }
}

/**
 * Get karma leaderboard
 */
export async function getKarmaLeaderboard(
  storage: KVStore,
  limit: number = 10,
): Promise<Array<{ userId: string; karma: KarmaData }>> {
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

  const results: Array<{ userId: string; karma: KarmaData }> = [];
  for (const { userId } of leaderboard) {
    const karma = await getUserKarma(userId, storage);
    if (karma === null) continue;
    if (!Number.isFinite(karma.points)) throw new Error('Invalid karma score');
    results.push({ userId, karma });
  }
  return results.sort((a, b) => b.karma.points - a.karma.points).slice(0, limit);
}
