import { matchesBotMention, USER_MENTION } from '../shared/slack/text';

const query = new RegExp(String.raw`${USER_MENTION.source}\s+karma\s+${USER_MENTION.source}`, 'gi');
const leaderboard = new RegExp(String.raw`^${USER_MENTION.source}\s+leaderboard$`, 'i');
// Capture the entire operand so malformed decimals cannot become smaller writes.
const KARMA_OPERATION = new RegExp(
  String.raw`${USER_MENTION.source}\s*(\+{2,}|-{2,}|[+-]=\s*\d[^\s<>]*)`,
  'g',
);

export function parseKarmaRequest(message: string, botId: string | undefined) {
  const text = message.trim();
  // A score query takes precedence over operators following the target.
  for (const [, recipient, targetUserId] of text.matchAll(query)) {
    if (targetUserId && matchesBotMention(recipient, botId))
      return { kind: 'score', targetUserId } as const;
  }
  if (matchesBotMention(leaderboard.exec(text)?.[1], botId))
    return { kind: 'leaderboard' } as const;
  return undefined;
}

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
