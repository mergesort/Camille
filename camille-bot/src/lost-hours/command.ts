import type Big from 'big.js';
import { hourUnit, parseHours } from './hours';
import { CHANNEL_MENTION } from '../shared/slack/text';

const adjustment = new RegExp(String.raw`${CHANNEL_MENTION.source}\s*([+-])=?\s*(\d\S*)`, 'g');
const negative = new RegExp(String.raw`${CHANNEL_MENTION.source}\s*[+-]=\s*-\s*\d`, 'g');

export function parseLostHoursCommand(text: string, channel: string) {
  const forChannel = (match: RegExpMatchArray) => match[1] === channel;
  if ([...text.matchAll(negative)].some(forChannel)) return { kind: 'negative' } as const;
  const match = [...text.matchAll(adjustment)].find(forChannel);
  if (!match?.[2] || !match[3]) return { kind: 'no_match' } as const;
  const operator = match[2];
  const amount = parseHours(match[3].replace(/[.,!?;:]$/, ''));
  if (!amount || amount.lte(0) || amount.gt(1000)) {
    return { kind: 'invalid', operator } as const;
  }
  const context =
    text.slice(match.index + match[0].length).trim() || text.slice(0, match.index).trim();
  return {
    kind: 'change',
    operator,
    amount,
    context,
  } as const;
}

export function formatCrossPostMessage(
  userId: string,
  operator: string,
  hours: Big,
  context: string,
) {
  const action = operator === '+' ? 'lost' : 'recovered';
  const report = `<@${userId}> ${action} ${hours.toFixed()} ${hourUnit(hours)}`;
  return context ? `${report}: ${context}` : report;
}
