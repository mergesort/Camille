import type Big from 'big.js';
import { hourUnit, parseHours } from './hours';
import {
  createLostHoursIncrementRegex,
  createLostHoursMalformedNegativeRegex,
} from '../shared/regex/patterns';

export function parseLostHoursCommand(text: string, channel: string) {
  if (createLostHoursMalformedNegativeRegex(channel).test(text))
    return { kind: 'negative' } as const;
  const match = createLostHoursIncrementRegex(channel).exec(text);
  if (!match?.[1] || !match[2]) return { kind: 'no_match' } as const;
  const operator = match[1];
  const amount = parseHours(match[2].replace(/[.,!?;:]$/, ''));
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
