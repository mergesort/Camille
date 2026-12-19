import { KARMA_OPERATION } from '../shared/regex/patterns';

export interface KarmaOperation {
  targetUserId: string;
  change: number;
}

const MAX_KARMA_CHANGE = 10;
// For repeated recipients, keep Camille's existing precedence regardless of message order.
const precedence = ['++', '--', '+=', '-='];

function points(token: string) {
  if (token[1] !== '=') return token.length - 1;
  const operand = token
    .slice(2)
    .trim()
    .replace(/[.,!?;:]$/, '');
  if (!/^\d+(?:\.\d+)?$/.test(operand)) return undefined;
  return Number.parseInt(operand, 10);
}

export function parseKarmaOperations(message: string, sender: string) {
  const matches = [...message.matchAll(KARMA_OPERATION)];
  const operations: KarmaOperation[] = [];
  const recipients = new Set<string>();
  let selfKarmaAttempt = false;
  for (const operator of precedence) {
    for (const [, targetUserId, token] of matches) {
      if (!targetUserId || !token?.startsWith(operator) || recipients.has(targetUserId)) continue;
      const value = points(token);
      if (value === undefined) continue;
      if (targetUserId === sender) {
        selfKarmaAttempt = true;
        continue;
      }
      recipients.add(targetUserId);
      const amount = Math.min(value, MAX_KARMA_CHANGE);
      operations.push({ targetUserId, change: operator.startsWith('+') ? amount : -amount });
    }
  }
  return { operations, selfKarmaAttempt };
}
