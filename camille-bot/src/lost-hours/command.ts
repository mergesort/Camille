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
  const rawValue = Number(match[2]);
  if (rawValue <= 0 || rawValue > 1000) return { kind: 'invalid', operator, rawValue } as const;
  const context =
    text.slice(match.index + match[0].length).trim() || text.slice(0, match.index).trim();
  return {
    kind: 'change',
    operator,
    rawValue,
    changeValue: operator === '+' ? rawValue : -rawValue,
    context,
  } as const;
}

export function formatCrossPostMessage(userId: string, change: number, context: string) {
  const hours = Math.abs(change);
  const unit = hours === 1 ? 'hour' : 'hours';
  const action = change >= 0 ? 'lost' : 'recovered';
  const report = `<@${userId}> ${action} ${hours} ${unit}`;
  return context ? `${report}: ${context}` : report;
}
