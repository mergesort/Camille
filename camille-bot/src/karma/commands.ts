import {
  KARMA_INCREMENT_REGEX,
  KARMA_DECREMENT_REGEX,
  KARMA_ADD_REGEX,
  KARMA_SUBTRACT_REGEX,
} from '../shared/regex/patterns';

const MAX_KARMA_CHANGE = 10;

export interface KarmaOperation {
  targetUserId: string;
  change: number;
}

// Preserve operator precedence when the same person appears more than once.
const operators = [
  [KARMA_INCREMENT_REGEX, (value: string) => value.length - 1],
  [KARMA_DECREMENT_REGEX, (value: string) => 1 - value.length],
  [KARMA_ADD_REGEX, (value: string) => Math.floor(Number(value))],
  [KARMA_SUBTRACT_REGEX, (value: string) => -Math.floor(Number(value))],
] as const;

export function parseKarmaOperations(message: string, sender: string) {
  const operations: KarmaOperation[] = [];
  const recipients = new Set<string>();
  let selfKarmaAttempt = false;
  for (const [pattern, amount] of operators) {
    for (const [, targetUserId, value] of message.matchAll(pattern)) {
      if (!targetUserId || !value) continue;
      if (targetUserId === sender) {
        selfKarmaAttempt = true;
        continue;
      }
      if (recipients.has(targetUserId)) continue;
      recipients.add(targetUserId);
      const change = Math.max(-MAX_KARMA_CHANGE, Math.min(MAX_KARMA_CHANGE, amount(value)));
      operations.push({ targetUserId, change });
    }
  }
  return { operations, selfKarmaAttempt };
}
